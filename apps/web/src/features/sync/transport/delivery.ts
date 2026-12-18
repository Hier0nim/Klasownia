import { finishRestore } from "./transfer.ts";
import { createSignal } from "solid-js";
import {
  HubConnectionBuilder,
  HttpTransportType,
  LogLevel,
  HubConnectionState,
} from "@microsoft/signalr";
import type { openReplica } from "../../../app/indexed-storage.ts";
import { retryScore, type Enrollment } from "../replica/commands.ts";
import {
  ApiError,
  csrf,
  current,
  exclusive,
  devices,
  clearEnrollment,
  pull,
  send,
} from "./http.ts";

type Storage = Awaited<ReturnType<typeof openReplica>>;
export const [unsupported, setUnsupported] = createSignal(false);
export const [syncStatus, setSyncStatus] = createSignal<
  "pending" | "confirmed" | "offline" | "attention" | "rejected"
>("pending");

/** Keep the original request until a checked receipt and a complete pull survive a local commit. */
async function deliver(scope: Enrollment, store: Storage, changed: () => void) {
  const { sync } = store;
  for (;;) {
    const { replica, first, cursor } = await sync.read();
    if (!current(scope)) return "attention";
    if (replica.blocked) {
      if (!(await devices()).some((device) => device.isCurrent && device.id === scope.deviceId))
        throw new ApiError(409, "deviceChanged");
      return "attention";
    }
    if (replica.restore) {
      await finishRestore(scope, store, replica.restore);
      // A retry can finish in a different tab, after the teacher started editing.
      changed();
      return "pending";
    }
    if (first && (!first.attempt || first.predecessor !== undefined)) {
      await pull(scope, replica.rows);
      return "attention";
    }
    const { rows } = replica;
    let receipt = cursor;
    if (first?.attempt) {
      if (first.rejected) {
        const incoming = await pull(scope, rows);
        const replacement =
          first.rejected === "revisionConflict" && retryScore(first.attempt, rows, incoming.rows);
        if (replacement) {
          await sync.replace(first.mutationId, replacement);
          continue;
        }
        if (await sync.install(cursor, first.mutationId, incoming, true)) changed();
        const latest = await sync.read();
        if (latest.first) continue;
        return latest.replica.rejected?.length ? "rejected" : "confirmed";
      }
      try {
        receipt = await send(
          first.attempt.operation,
          first.attempt.body,
          first.mutationId,
          scope.generation,
        );
        if (receipt <= cursor) throw new Error("Outdated receipt");
      } catch (error) {
        const conflict =
          error instanceof ApiError && error.status === 409 && error.code === "revisionConflict";
        if (!conflict && !(error instanceof ApiError && [400, 413].includes(error.status)))
          throw error;
        await sync.reject(first.mutationId, conflict ? "revisionConflict" : "invalid");
        continue;
      }
    }
    const incoming = await pull(scope, rows);
    if (incoming.rows.cursor < receipt) throw new Error("Incomplete pull");
    if (!(await sync.install(cursor, first?.mutationId, incoming, false, receipt))) continue;
    if (first || cursor !== incoming.rows.cursor) changed();
    const latest = await sync.read();
    if (!latest.first) return latest.replica.rejected?.length ? "rejected" : "confirmed";
  }
}

/** Hints never carry state. Queue another HTTP read if a hint arrives during a pull. */
export function startDelivery(scope: Enrollment, store: Storage, changed: () => void) {
  let running = false,
    requested = false,
    stopped = false;
  let retry: number | undefined;
  let live: ReturnType<HubConnectionBuilder["build"]> | undefined;
  async function connect() {
    if (stopped || live || !navigator.onLine) return;
    const connection = new HubConnectionBuilder()
      .withUrl(scope.origin + "/api/sync/live", {
        withCredentials: true,
        transport: HttpTransportType.WebSockets,
        headers: { "X-CSRF-Token": await csrf() },
      })
      .configureLogging(LogLevel.None)
      .build();
    live = connection;
    connection.on("Changed", wake);
    connection.onclose(() => {
      live = undefined;
      wake();
    });
    try {
      await connection.start();
      wake();
    } catch {
      live = undefined;
    }
  }
  function wake() {
    if (stopped || !current(scope)) {
      stopped = true;
      requested = false;
      void live?.stop();
      return;
    }
    if (!navigator.onLine) {
      setSyncStatus("offline");
      return;
    }
    requested = true;
    if (running) return;
    running = true;
    clearTimeout(retry);
    void exclusive(scope, async () => {
      while (requested && !stopped) {
        requested = false;
        try {
          const status = await deliver(scope, store, changed);
          if (!current(scope)) return;
          setSyncStatus(store.hasUnsavedWorkspace() ? "attention" : status);
          if (status === "confirmed" || status === "rejected") await connect();
        } catch (error) {
          if (!current(scope)) return;
          if (
            error instanceof ApiError &&
            (error.status === 401 ||
              ["generationChanged", "workspaceChanged", "deviceChanged", "historyExpired"].includes(
                error.code ?? "",
              ))
          ) {
            stopped =
              error.status === 401 ||
              ["workspaceChanged", "deviceChanged"].includes(error.code ?? "");
            if (stopped) {
              try {
                await store.sync.block("revoked");
                await store.sync.revoke();
              } finally {
                clearEnrollment(scope, false);
                changed();
                await live?.stop();
              }
            } else {
              await store.sync.block(error.code!);
              changed();
            }
            setSyncStatus("attention");
            return;
          }
          if (error instanceof ApiError && [400, 409, 413].includes(error.status)) {
            setSyncStatus("rejected");
            return;
          }
          setSyncStatus("offline");
          retry = window.setTimeout(wake, 2500);
          return;
        }
      }
    })
      .catch(() => {
        // A rejected lock never entered the delivery loop to consume this wake.
        requested = false;
        if (!current(scope)) stopped = true;
        else setSyncStatus("attention");
      })
      .finally(() => {
        running = false;
        if (requested) wake();
      });
  }
  window.addEventListener("focus", wake);
  window.addEventListener("online", wake);
  window.addEventListener("offline", wake);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) wake();
  });
  window.setInterval(() => {
    if (!document.hidden && live?.state !== HubConnectionState.Connected) wake();
  }, 15000);
  wake();
  return wake;
}
