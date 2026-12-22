import { createSignal } from "solid-js";
import { GenerationMismatchError, openClassroomStore, type StoreAdmin } from "../storage/index.ts";
import { hasDirtyReplicaScopes, readReplicaState } from "../storage/replica.ts";
import { eraseReplica } from "../storage/sign-out.ts";
import { getStoreBackend } from "../storage/store.ts";
import { transport, type Snapshot as SyncSnapshot } from "../sync/http.ts";
import type { DeliveryState } from "../sync/delivery.ts";
import { hasPending, installSnapshot, openReplica, startDelivery } from "../sync/delivery.ts";
import {
  activate,
  apiOrigin,
  clearEnrollment,
  current,
  destination,
  enrollment,
  resumeLogout,
  fenceEnrollmentLogout,
  logoutPending,
  pendingEnrollmentLogout,
  releaseLogoutMarker,
  type Enrollment,
} from "../features/sync/transport/http.ts";
import { restoredClassroom } from "./backup.ts";
import { recordsFromClassroom } from "./account-snapshot.ts";

export type { DeliveryState, SyncSnapshot };

interface LocalSession {
  readonly kind: "local";
  readonly admin: StoreAdmin;
}

interface SharedSession {
  readonly kind: "shared";
  scope: Enrollment;
  readonly admin: StoreAdmin;
  readonly transport: ReturnType<typeof transport>;
  stopDelivery: () => void;
}

export type ActiveSession = LocalSession | SharedSession;

const [deliveryState, setDeliveryState] = createSignal<DeliveryState | "local">("local");
export { deliveryState };

let session: ActiveSession | undefined;
let logoutRetry: number | undefined;
let logoutOnline = false;

function handleDelivery(active: SharedSession, state: DeliveryState) {
  if (session !== active) return;
  setDeliveryState(state);
  if (state !== "revoked") return;
  active.stopDelivery();
  if (current(active.scope) && clearEnrollment(active.scope) && typeof window !== "undefined")
    window.dispatchEvent(new Event("klasownia-enrollment-changed"));
}

function restartDelivery(active: SharedSession) {
  active.stopDelivery = () => {};
  if (!current(active.scope)) return;
  active.stopDelivery = startDelivery(active.admin, active.transport, (state) =>
    handleDelivery(active, state),
  );
}

function scheduleLogoutRetry(delay: number) {
  if (typeof window === "undefined") return;
  clearTimeout(logoutRetry);
  logoutRetry = window.setTimeout(() => void resumePendingLogout(), delay);
}

/** Finish local erasure left by an interrupted logout before the marker is dropped. */
async function recoverPendingReplicaLogout() {
  const pending = pendingEnrollmentLogout();
  if (!pending) return;
  const admin = await openReplica(pending.workspaceId);
  try {
    if (getStoreBackend(admin).lifetime === pending.lifetime)
      await eraseReplica(admin, pending.revision);
  } catch (error) {
    // A changed revision or lifetime means newer edits or a completed erase; keep the data.
    if (!(error instanceof GenerationMismatchError)) throw error;
  } finally {
    admin.close();
  }
  clearEnrollment(pending);
}

/** Finish a durable local logout fence when the network allows, without blocking local use. */
export async function resumePendingLogout() {
  clearTimeout(logoutRetry);
  if (!apiOrigin || !logoutPending() || typeof navigator === "undefined") return;
  if (!logoutOnline && typeof window !== "undefined") {
    logoutOnline = true;
    window.addEventListener("online", () => void resumePendingLogout());
  }
  try {
    await resumeLogout(recoverPendingReplicaLogout);
  } catch {
    /* Retried below or on reconnect. */
  }
  // Some browsers miss the online event when the page loaded offline.
  if (logoutPending()) scheduleLogoutRetry(10000);
}

/** Open the isolated shared replica when a binding exists, or this browser's local save. */
export async function initializeSession(): Promise<ActiveSession> {
  if (session) return session;
  const scope = enrollment();
  if (scope && current(scope)) {
    const admin = await openReplica(scope.workspaceId);
    const tx = transport(scope.workspaceId, { scope, admin });
    const active: SharedSession = {
      kind: "shared",
      scope,
      admin,
      transport: tx,
      stopDelivery: () => {},
    };
    session = active;
    setDeliveryState("pending");
    restartDelivery(active);
    return active;
  }
  const admin = await openClassroomStore({ kind: "unpaired" });
  session = { kind: "local", admin };
  setDeliveryState("local");
  void resumePendingLogout();
  return session;
}

export function activeSession() {
  return session;
}

export function hasSavedEnrollment() {
  return Boolean(enrollment());
}

export function activeScope() {
  return session?.kind === "shared" && current(session.scope) ? session.scope : undefined;
}

export function activeAdmin() {
  return session?.admin;
}

export function isShared() {
  return session?.kind === "shared";
}

export function stopDelivery() {
  if (session?.kind === "shared") session.stopDelivery();
}

export { transport as syncTransport };

export async function hasPendingSession() {
  return session?.kind === "shared"
    ? (await hasPending(session.admin)) || (await hasDirtyReplicaScopes(session.admin))
    : false;
}

export async function signOutShared(discard: boolean, revision: number) {
  const active = session;
  if (active?.kind !== "shared" || !current(active.scope)) throw new Error("Enrollment changed");
  active.stopDelivery();
  try {
    if (revision !== (await active.admin.store.getRevision())) return false;
    if (!discard && (await hasPendingSession())) return false;
    const marker = fenceEnrollmentLogout(
      active.scope,
      revision,
      getStoreBackend(active.admin).lifetime,
    );
    try {
      await eraseReplica(active.admin, revision);
    } catch (error) {
      releaseLogoutMarker(marker);
      if (error instanceof GenerationMismatchError) return false;
      throw error;
    }
    try {
      clearEnrollment(active.scope);
    } finally {
      // The marker keeps the erased replica inaccessible if binding removal failed.
      location.reload();
    }
    return true;
  } finally {
    if (current(active.scope)) restartDelivery(active);
  }
}

async function commitSnapshot(active: SharedSession, snapshot: SyncSnapshot, revision: number) {
  if (!current(active.scope)) throw new Error("Enrollment changed");
  await installSnapshot(active.admin, snapshot, revision);
  // Invalidate submissions other tabs prepared before this explicit replacement.
  const next: Enrollment = {
    ...active.scope,
    generation: snapshot.generation,
    enrollmentId: crypto.randomUUID(),
  };
  activate(next, active.scope);
  active.scope = next;
}

/** Create and bind this browser's replica after the user chose the shared data. */
export async function activateFreshEnrollment(
  workspaceId: string,
  deviceId: string,
  snapshot: SyncSnapshot,
) {
  const scope: Enrollment = {
    origin: apiOrigin,
    workspaceId,
    generation: snapshot.generation,
    deviceId,
    enrollmentId: crypto.randomUUID(),
  };
  const admin = await openReplica(workspaceId);
  try {
    const revision = await admin.store.getRevision();
    if (!(await hasPending(admin)) && !(await hasDirtyReplicaScopes(admin))) {
      await installSnapshot(admin, snapshot, revision);
    } else {
      // Reconnect to the same workspace with the unsent classroom still visible.
      scope.generation = (await readReplicaState(admin)).generation;
    }
    activate(scope);
  } finally {
    admin.close();
  }
}

async function sharedDestination(active: SharedSession) {
  const target = await destination();
  if (target.workspaceId !== active.scope.workspaceId || target.deviceId !== active.scope.deviceId)
    throw new Error("Different session");
  if (!current(active.scope)) throw new Error("Enrollment changed");
  return target;
}

export async function restoreBasis() {
  const active = session;
  if (active?.kind !== "shared") return;
  const revision = await active.admin.store.getRevision();
  const { generation, cursor } = await readReplicaState(active.admin);
  return { revision, generation, cursor };
}

/** Only replace the server state the browser had pulled when the user reviewed the backup. */
export async function restoreSharedClassroom(
  classroom: string,
  savedAt: number,
  basis: Awaited<ReturnType<typeof restoreBasis>>,
) {
  const active = session;
  if (!basis || active?.kind !== "shared") throw new Error("Not a shared workspace");
  const records = recordsFromClassroom(restoredClassroom(classroom, savedAt, Date.now()));
  await sharedDestination(active);
  active.stopDelivery();
  try {
    if ((await hasPendingSession()) || (await active.admin.store.getRevision()) !== basis.revision)
      throw new Error("Classroom changed");
    const snapshot = await active.transport.replace(
      basis.generation,
      basis.cursor,
      records,
      basis.revision,
    );
    await commitSnapshot(active, snapshot, basis.revision);
  } catch (error) {
    restartDelivery(active);
    throw error;
  }
}

/** Replace local shared data with a fresh server snapshot after an explicit recovery choice. */
export async function refreshSharedSnapshot(revision: number) {
  const active = session;
  if (!active || active.kind !== "shared") throw new Error("Not a shared workspace");
  await sharedDestination(active);
  active.stopDelivery();
  try {
    const snapshot = await active.transport.snapshot();
    await commitSnapshot(active, snapshot, revision);
    return snapshot;
  } catch (error) {
    restartDelivery(active);
    throw error;
  }
}
