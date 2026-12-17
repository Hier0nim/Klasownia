import type { Action, Attempt, Enrollment, Replica } from "../features/sync/replica/commands.ts";
import { counter, uuid } from "../features/sync/replica/rows.ts";
import { sameJson } from "./teaching-documents.ts";
import * as v from "valibot";

/** A browser save belongs to one workspace and cannot follow a server restore. */
export interface Binding {
  workspaceId: string;
  generation: number;
}

/** Last complete pull. Local edits never advance these counters. */
export interface ServerBase extends Binding {
  cursor: number;
  replica: Replica;
}

/** Ordered by local commit. Older unsendable batches have no attempt and require recovery. */
export interface PendingBatch extends Binding {
  localRevision: number;
  enrollmentId: string;
  attempt?: Attempt;
  predecessor?: number;
  rejected?: "revisionConflict" | "invalid";
  action?: Action;
  mutationId: string;
  baseCursor: number;
}

export const enrollmentSchema = v.strictObject({
  workspaceId: uuid,
  generation: counter,
  deviceId: uuid,
  enrollmentId: uuid,
  origin: v.string(),
});

/** Validate the stored owner and the pinned read cursor inside each transaction. */
export function checkServerBase(scope: Enrollment, base?: ServerBase) {
  const rows = base?.replica?.rows;
  if (
    !base ||
    !rows ||
    !sameJson(scope, base.replica.scope) ||
    base.workspaceId !== scope.workspaceId ||
    base.generation !== scope.generation ||
    rows.workspaceId !== scope.workspaceId ||
    rows.generation !== scope.generation ||
    !v.is(counter, base.cursor) ||
    !base.cursor ||
    rows.cursor !== base.cursor
  )
    throw new Error("Missing or mismatched server baseline");
  return base;
}
