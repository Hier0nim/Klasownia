import { anotherTabHasDraft } from "./draft-lock.ts";
import { openDB, type DBSchema } from "idb";
import { resumeBackupClocks, type ParsedBackup } from "../../../app/backup.ts";
import type { openReplica } from "../../../app/indexed-storage.ts";
import type { TeachingData } from "../../../app/teaching-documents.ts";
import type { Enrollment } from "../replica/commands.ts";
import {
  activate,
  ApiError,
  apiOrigin,
  destination,
  current,
  exclusive,
  pull,
  send,
  transferBody,
  type Destination,
} from "./http.ts";

type Storage = Awaited<ReturnType<typeof openReplica>>;
interface Uploads extends DBSchema {
  uploads: {
    key: string;
    value: ReturnType<typeof transferBody> & { target: Destination; mode: "empty" | "upload" };
  };
}
function definite(error: unknown) {
  return error instanceof ApiError && [400, 409, 410, 413].includes(error.status);
}

function openUploads() {
  return openDB<Uploads>("klasownia-first-upload", 1, {
    upgrade(db) {
      db.createObjectStore("uploads");
    },
  });
}
/** An upload may have committed even if the device missed its receipt. */
export async function clearUpload(deviceId: string) {
  const db = await openUploads();
  try {
    await db.delete("uploads", `${apiOrigin}:${deviceId}`);
  } finally {
    db.close();
  }
}
/** Reuse the mutation only when both the choice and the confirmed bytes still match. */
export async function upload(target: Destination, data: TeachingData, mode: "empty" | "upload") {
  const db = await openUploads();
  const key = `${apiOrigin}:${target.deviceId}`;
  try {
    const previous = await db.get("uploads", key);
    const retry =
      previous?.mode === mode &&
      previous.body === transferBody(target, data, previous.mutationId).body;
    const request = retry ? previous : { target, mode, ...transferBody(target, data) };
    if (!retry) await db.put("uploads", request, key);
    try {
      await send(
        `teaching/initial-upload?deviceId=${target.deviceId}`,
        request.body,
        request.mutationId,
        target.generation,
      );
    } catch (error) {
      if (definite(error)) await db.delete("uploads", key);
      throw error;
    }
    await db.delete("uploads", key);
  } finally {
    db.close();
  }
}

/** Replay a confirmed restore with its original bytes, including across its generation change. */
export async function finishRestore(
  scope: Enrollment,
  store: Storage,
  request: { mutationId: string; body: string },
) {
  const next = { ...scope, generation: scope.generation + 1 };
  let receipt: number;
  try {
    receipt = await send(
      `teaching/restore?deviceId=${scope.deviceId}`,
      request.body,
      request.mutationId,
      next.generation,
    );
  } catch (error) {
    if (definite(error)) await store.sync.cancelRestore();
    throw error;
  }
  const incoming = await pull(next);
  if (incoming.rows.cursor < receipt || !current(scope)) throw new Error("Stale restore");
  await store.sync.refresh(next, incoming);
  activate(next, scope);
}
export function restoreShared(
  scope: Enrollment,
  store: Storage,
  backup: ParsedBackup,
  cursor: number,
) {
  return exclusive(scope, async () => {
    const target = await destination();
    if (
      target.workspaceId !== scope.workspaceId ||
      target.generation !== scope.generation ||
      target.deviceId !== scope.deviceId ||
      target.cursor !== cursor ||
      store.hasUnsavedWorkspace()
    )
      return "stale" as const;
    const workspace = resumeBackupClocks(backup.workspace, backup.savedAt);
    if (!workspace) return "invalid" as const;
    const request = transferBody(target, { workspace, ocenomat: backup.ocenomat });
    if (await anotherTabHasDraft(scope)) return "draft" as const;
    if (!(await store.sync.prepareRestore(cursor, request))) return "stale" as const;
    await finishRestore(scope, store, request);
    return "saved" as const;
  });
}
