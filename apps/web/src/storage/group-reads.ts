import { ValidationError } from "./errors.ts";
import { parseToolOwner } from "../classroom/records.ts";
import { requireStoredVersion, targetTable } from "./targets.ts";
import { GROUP_RECORD_KINDS } from "./types.ts";
import type { StorageDatabase } from "./schema.ts";
import type {
  GroupSnapshot,
  ObservedValue,
  ProfileRecord,
  QuickRecord,
  QuickSlotSnapshot,
  RecordGuard,
  RecordRef,
  StoreFence,
  ToolOwner,
} from "./types.ts";

export function groupTables(db: StorageDatabase) {
  return [...GROUP_RECORD_KINDS.map((kind) => targetTable(db, kind)), db.profiles, db.quicks];
}

function required<T>(row: ObservedValue<T> | undefined, target: RecordRef): ObservedValue<T> {
  if (!row) throw new ValidationError(`Incomplete group: missing ${target.kind}.`);
  return { value: row.value, version: requireStoredVersion(row.version, target.kind) };
}

async function quickPointer(db: StorageDatabase, tool: ToolOwner) {
  return required(await db.quicks.get(tool), { kind: "quick", tool });
}

/** Called inside the caller's read transaction so membership cannot change between requests. */
export async function queryGroup(
  db: StorageDatabase,
  fence: StoreFence,
  groupId: string,
  pointer?: ObservedValue<QuickRecord> & { readonly tool: ToolOwner },
): Promise<GroupSnapshot | null> {
  const [scopeRow, lifecycle, name, membership, order, session, draw, division, rows] =
    await Promise.all([
      db.scopes.get(groupId),
      db.lifecycles.get(groupId),
      db.names.get(groupId),
      db.memberships.get(groupId),
      db.orders.get(groupId),
      db.sessions.get(groupId),
      db.draws.get(groupId),
      db.divisions.get(groupId),
      db.profiles.where("groupId").equals(groupId).toArray(),
    ]);
  if (!scopeRow) return null;
  const guards: RecordGuard[] = [];
  function observe<T>(target: RecordRef, row: ObservedValue<T> | undefined) {
    const observed = required(row, target);
    guards.push({ target, expected: observed.version });
    return observed;
  }
  const base = {
    scope: observe({ kind: "scope", groupId }, scopeRow),
    lifecycle: observe({ kind: "lifecycle", groupId }, lifecycle),
    name: observe({ kind: "name", groupId }, name),
    membership: observe({ kind: "membership", groupId }, membership),
    order: observe({ kind: "order", groupId }, order),
    session: observe({ kind: "session", groupId }, session),
    draw: observe({ kind: "draw", groupId }, draw),
    division: observe({ kind: "division", groupId }, division),
  };
  const profiles = new Map<string, ObservedValue<ProfileRecord>>();
  for (const row of rows) {
    const target = { kind: "profile", groupId, participantId: row.participantId } as const;
    profiles.set(row.participantId, observe(target, row));
  }
  const ids = [...base.membership.value.participantIds, ...base.session.value.guestIds];
  if (profiles.size !== ids.length || ids.some((id) => !profiles.has(id))) {
    throw new ValidationError(`Group ${groupId} has missing profiles or unexpected profiles.`);
  }
  const { scope } = base.scope.value;
  let quick = null;
  if (scope === "quick") {
    const tool = parseToolOwner(base.scope.value.tool, "quick group owner");
    quick = pointer ?? { tool, ...(await quickPointer(db, tool)) };
    if (quick.tool !== tool || quick.value.groupId !== groupId) {
      throw new ValidationError(`Quick slot ${tool} does not match group ${groupId}.`);
    }
    guards.push({ target: { kind: "quick", tool }, expected: quick.version });
  } else if (pointer) {
    throw new ValidationError(`Quick slot ${pointer.tool} points to a different scope.`);
  }
  return { fence, groupId, ...base, profiles, quick, guards };
}

export async function queryQuickSlot(
  db: StorageDatabase,
  fence: StoreFence,
  tool: ToolOwner,
): Promise<QuickSlotSnapshot> {
  const quick = await quickPointer(db, tool);
  const id = quick.value.groupId;
  const group = id === null ? null : await queryGroup(db, fence, id, { tool, ...quick });
  if (id !== null && !group) throw new ValidationError(`Quick slot ${tool} has no group.`);
  return { fence, tool, quick, group };
}
