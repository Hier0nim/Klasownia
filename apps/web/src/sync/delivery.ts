import { validateUuidField } from "../classroom/records.ts";
import { StoreClosedError, GenerationMismatchError, ValidationError } from "../storage/errors.ts";
import {
  acknowledgeReplicaPending,
  applyReplicaPull,
  ensureReplicaState,
  hasDirtyReplicaScopes,
  hasPending,
  installReplicaSnapshot,
  parsePending,
  quarantineReplicaPending,
  readDeliveryHead,
  replicaWorkspaceId,
  watchReplicaPending,
  type ReplicaSnapshot,
} from "../storage/replica.ts";
import { openClassroomStore } from "../storage/store.ts";
import type { PendingEncodeInput, StoreAdmin } from "../storage/types.ts";
import type { components } from "./contract.d.ts";

export type { ReplicaSnapshot } from "../storage/replica.ts";

export type ChangeEvent = "ready" | "changed" | "disconnected" | "waiting" | "polling";
type Batch = components["schemas"]["Batch"];
export type BatchIdentity = Pick<Batch, "workspaceId" | "generation" | "batchId">;

export class DeliveryError extends Error {
  readonly kind: "conflict" | "generation" | "revoked" | "invalid";

  constructor(kind: DeliveryError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

export interface DeliveryTransport {
  /** Hints only. The pull response remains authoritative for cursor and generation. */
  listen?(notify: (event: ChangeEvent) => void): () => void;
  /** Cancellation stops preparation. A dispatched write may still reach the server. */
  write(bytes: Uint8Array, batch: BatchIdentity, signal?: AbortSignal): Promise<void>;
  pull(generation: string, cursor: number, signal?: AbortSignal): Promise<ReplicaSnapshot>;
}

export type DeliveryState =
  "pending" | "confirmed" | "offline" | "attention" | "revoked" | "generation";

const textEncoder = new TextEncoder();

function encodePending(workspaceId: string, input: PendingEncodeInput): Uint8Array {
  const body = {
    workspaceId,
    batchId: input.batchId,
    generation: input.generation,
    guards: [...input.plan.guards],
    changes: [...input.plan.changes],
    ...(input.gameBases === undefined || input.gameBases.length === 0
      ? {}
      : { gameBases: input.gameBases }),
  } satisfies Batch;
  return textEncoder.encode(JSON.stringify(body));
}

/** Open the durable enrolled replica for a workspace. */
export async function openReplica(workspaceId: string, generation?: string): Promise<StoreAdmin> {
  const workspace = validateUuidField(workspaceId, "workspaceId");
  const admin = await openClassroomStore(
    { kind: "enrolled", workspaceId: workspace },
    {
      ...(generation === undefined ? {} : { generation }),
      encodePending: (input) => encodePending(workspace, input),
    },
  );
  try {
    await ensureReplicaState(admin);
    return admin;
  } catch (error) {
    admin.close();
    throw error;
  }
}

/** Install an authorized enrollment or replacement snapshot atomically. */
export async function installSnapshot(
  admin: StoreAdmin,
  snapshot: ReplicaSnapshot,
  expectedRevision?: number,
): Promise<void> {
  await installReplicaSnapshot(admin, snapshot, expectedRevision);
}

export { hasPending };

/** Recovery can commit in IndexedDB before the new account binding reaches other tabs. */
export async function checkSubmission(
  admin: StoreAdmin,
  expected: { batchId: string } | { revision: number },
) {
  const current =
    "batchId" in expected
      ? await admin.getPending(expected.batchId)
      : (await admin.store.getRevision()) === expected.revision;
  if (!current) throw new Error("Classroom changed");
}

type Outcome = "done" | "retry" | "stop" | "again";

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const maybe = timer as unknown as { unref?: () => void };
  maybe.unref?.();
}

class DeliveryStopped {}
const deliveryStopped = new DeliveryStopped();

/** Deliver durable pending batches and advance complete pulls under a cross-tab Web Lock. */
export function startDelivery(
  admin: StoreAdmin,
  transport: DeliveryTransport,
  notify: (state: DeliveryState) => void,
): () => void {
  let stopped = false;
  let attempting = false;
  let trailingPull = false;
  let slowPoll = false;
  let stopHints: (() => void) | undefined;
  const stopController = new AbortController();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoff = 250;
  let lastState: DeliveryState | undefined;
  let attentionDue = false;
  let unsubscribePending: (() => void) | undefined;
  let removeListeners: (() => void) | undefined;
  let periodicTimer: ReturnType<typeof setTimeout> | undefined;
  let continueTimer: ReturnType<typeof setTimeout> | undefined;
  const workspaceId = replicaWorkspaceId(admin);
  const lockName = `klasownia-sync:${workspaceId}`;

  async function raceStop<T>(promise: Promise<T>): Promise<T> {
    if (stopped) throw deliveryStopped;
    let onStop: (() => void) | undefined;
    const stopSignal = new Promise<never>((_, reject) => {
      onStop = () => reject(deliveryStopped);
      stopController.signal.addEventListener("abort", onStop);
    });
    try {
      return await Promise.race([promise, stopSignal]);
    } finally {
      if (onStop) stopController.signal.removeEventListener("abort", onStop);
    }
  }

  function publish(state: DeliveryState): void {
    if (stopped || lastState === state) return;
    lastState = state;
    notify(state);
  }

  function clearRetry(): void {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }

  function clearPeriodic(): void {
    if (periodicTimer !== undefined) {
      clearTimeout(periodicTimer);
      periodicTimer = undefined;
    }
  }

  function clearContinue(): void {
    if (continueTimer !== undefined) {
      clearTimeout(continueTimer);
      continueTimer = undefined;
    }
  }

  function visible(): boolean {
    return typeof document === "undefined" || !document.hidden;
  }

  function stopInternal(): void {
    if (stopped) return;
    stopped = true;
    stopController.abort();
    stopHints?.();
    clearRetry();
    clearPeriodic();
    clearContinue();
    unsubscribePending?.();
    unsubscribePending = undefined;
    removeListeners?.();
    removeListeners = undefined;
  }

  function scheduleRetry(): void {
    if (stopped) return;
    clearRetry();
    const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(backoff * 0.25)));
    const delay = backoff + jitter;
    backoff = Math.min(backoff * 2, 10_000);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      wake(false);
    }, delay);
    unrefTimer(retryTimer);
  }

  function schedulePeriodic(): void {
    clearPeriodic();
    if (stopped || !visible()) return;
    periodicTimer = setTimeout(
      () => {
        periodicTimer = undefined;
        if (stopped || !visible()) return;
        wake(false);
      },
      slowPoll ? 20_000 : 3_000,
    );
    unrefTimer(periodicTimer);
  }

  function scheduleContinue(): void {
    clearContinue();
    if (stopped) return;
    continueTimer = setTimeout(() => {
      continueTimer = undefined;
      wake(false);
    }, 0);
    unrefTimer(continueTimer);
  }

  async function deliver(): Promise<Outcome> {
    if (await hasDirtyReplicaScopes(admin)) publish("attention");
    for (let iterations = 0; ; iterations += 1) {
      if (stopped) return "stop";
      if (iterations >= 1000) return "again";
      const state = await readDeliveryHead(admin);
      if (!state.installed) {
        publish("attention");
        return "done";
      }
      const { head, revision: baseRevision } = state;
      if (head) {
        const batch = parsePending(head, workspaceId, state.generation);
        publish("pending");
        try {
          await raceStop(transport.write(head.bytes, batch, stopController.signal));
        } catch (error) {
          if (stopped || error instanceof DeliveryStopped) return "stop";
          if (!(error instanceof DeliveryError)) return "retry";
          const { kind } = error;
          if (kind === "revoked" || kind === "generation") {
            publish(kind);
            return "stop";
          }
          await quarantineReplicaPending(admin, head.batchId, kind);
          attentionDue = true;
          publish("attention");
          continue;
        }
        if (stopped) return "stop";
        await acknowledgeReplicaPending(admin, head.batchId);
        continue;
      }
      let snapshot: ReplicaSnapshot;
      try {
        snapshot = await raceStop(
          transport.pull(state.generation, state.cursor, stopController.signal),
        );
      } catch (error) {
        if (stopped || error instanceof DeliveryStopped) return "stop";
        if (!(error instanceof DeliveryError)) return "retry";
        const { kind } = error;
        if (kind === "revoked" || kind === "generation") {
          publish(kind);
          return "stop";
        }
        publish("attention");
        return "done";
      }
      if (stopped) return "stop";
      let result;
      try {
        result = await applyReplicaPull(
          admin,
          state.generation,
          state.cursor,
          snapshot,
          baseRevision,
        );
      } catch (error) {
        if (stopped) return "stop";
        if (error instanceof StoreClosedError) return "stop";
        if (error instanceof GenerationMismatchError) {
          publish("generation");
          return "stop";
        }
        if (error instanceof ValidationError) {
          publish("attention");
          return "done";
        }
        throw error;
      }
      if (result === "pending" || result === "stale") continue;
      if (await hasPending(admin)) continue;
      if (attentionDue) {
        attentionDue = false;
        publish("attention");
        return "done";
      }
      if (await hasDirtyReplicaScopes(admin)) {
        publish("attention");
        return "done";
      }
      publish("confirmed");
      return "done";
    }
  }

  async function runWithLock(): Promise<Outcome> {
    const locks =
      typeof navigator !== "undefined" &&
      "locks" in navigator &&
      typeof navigator.locks?.request === "function"
        ? navigator.locks
        : undefined;
    if (!locks) return deliver();
    let enteredLock = false;
    try {
      return await locks.request(lockName, { signal: stopController.signal }, async () => {
        enteredLock = true;
        if (stopped) return "stop";
        return await deliver();
      });
    } catch (error) {
      if (stopped || (error instanceof DOMException && error.name === "AbortError")) {
        return "stop";
      }
      if (enteredLock) throw error;
      if (error instanceof StoreClosedError) return "stop";
      return await deliver();
    }
  }

  async function attempt(): Promise<void> {
    if (stopped || attempting) return;
    attempting = true;
    trailingPull = false;
    try {
      let outcome: Outcome;
      try {
        outcome = await runWithLock();
      } catch (error) {
        if (stopped || error instanceof DeliveryStopped) return;
        if (error instanceof StoreClosedError) {
          stopInternal();
          return;
        }
        if (error instanceof GenerationMismatchError) {
          publish("generation");
          stopInternal();
          return;
        }
        if (error instanceof ValidationError) {
          publish("attention");
          return;
        }
        publish("attention");
        stopInternal();
        return;
      }
      if (stopped) return;
      if (outcome === "stop") {
        stopInternal();
        return;
      }
      if (outcome === "retry") {
        publish("offline");
        scheduleRetry();
        return;
      }
      if (outcome === "again") {
        scheduleContinue();
        return;
      }
      backoff = 250;
      if (trailingPull) scheduleContinue();
      else schedulePeriodic();
    } finally {
      attempting = false;
    }
  }

  function onChange(event: ChangeEvent) {
    if (stopped) return;
    if (event !== "changed") slowPoll = event === "ready" || event === "waiting";
    if (event === "polling" || event === "waiting") {
      if (periodicTimer !== undefined) schedulePeriodic();
      return;
    }
    // A commit can land after the server read but before local installation.
    if (attempting) trailingPull = true;
    else if (retryTimer === undefined && continueTimer === undefined) wake(false);
  }

  function wake(resetBackoff = true): void {
    if (stopped || attempting) return;
    if (resetBackoff) backoff = 250;
    clearRetry();
    clearPeriodic();
    clearContinue();
    void attempt();
  }

  try {
    unsubscribePending = watchReplicaPending(admin, wake);
    if (typeof window !== "undefined") {
      const onOnline = () => wake();
      const onFocus = () => wake();
      const onOffline = () => publish("offline");
      const onVisibility = () => {
        if (typeof document !== "undefined" && document.hidden) {
          clearPeriodic();
          return;
        }
        wake();
      };
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
      window.addEventListener("focus", onFocus);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibility);
      }
      removeListeners = () => {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
        window.removeEventListener("focus", onFocus);
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVisibility);
        }
      };
    }
  } catch (error) {
    if (error instanceof StoreClosedError || error instanceof GenerationMismatchError) {
      publish("generation");
      stopInternal();
      return () => {};
    }
    if (error instanceof ValidationError) {
      publish("attention");
      return () => {};
    }
    throw error;
  }
  stopHints = transport.listen?.(onChange);
  wake();
  return stopInternal;
}
