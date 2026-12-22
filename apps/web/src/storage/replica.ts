import { liveQuery } from "dexie";
import { reviewBackup, reviewRelatedRecords, type PortableRow } from "../classroom/backup.ts";
import {
  assertDenseList,
  draftGroup,
  expectClosedKeys,
  expectObject,
  isRemovableRef,
  parseGameValue,
  parseRecordValueForTarget,
  refKey,
  validateRecordRef,
  validateUuidField,
} from "../classroom/records.ts";
import { GenerationMismatchError, ValidationError } from "./errors.ts";
import type { DirtyScopeRow, ReplicaRow, StorageDatabase } from "./schema.ts";
import { getStoreBackend } from "./store.ts";
import {
  findRows,
  makeRow,
  primaryKeyOf,
  recordKinds,
  storedFromRow,
  targetTable,
} from "./targets.ts";
import { GROUP_RECORD_KINDS, TOOL_OWNERS } from "./types.ts";
import type { RecordRef, ScopedRef, StoreAdmin, StoredPending, StoredRecord } from "./types.ts";
import { parsePlan, validateGeneration } from "./validation.ts";

export const REPLICA_ROW_ID = "replica";

/** Only the envelope has been checked at the transport boundary. */
export interface ReplicaSnapshot {
  readonly generation: string;
  readonly cursor: number;
  readonly records: readonly unknown[];
  readonly deleted: readonly unknown[];
}

export interface ReplicaState {
  readonly workspaceId: string;
  readonly generation: string;
  readonly cursor: number;
  readonly installed: boolean;
}

export type PullApplyResult = "applied" | "pending" | "stale";

function invalid(message: string): never {
  throw new ValidationError(message);
}

function counter(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    invalid(`${label} must be a non-negative safe integer.`);
  }
  return value;
}

function expectArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) invalid(`${label} must be an array.`);
  assertDenseList(value, label);
  return value;
}

function parseSnapshot(input: unknown) {
  const object = expectObject(input, "snapshot");
  expectClosedKeys(object, ["generation", "cursor", "records", "deleted"], "snapshot");
  const generation = validateGeneration(object["generation"]);
  const cursor = counter(object["cursor"], "snapshot.cursor");
  const seen = new Set<string>();
  const records: StoredRecord[] = [];
  for (const [index, item] of expectArray(object["records"], "snapshot.records").entries()) {
    const label = `snapshot.records[${index}]`;
    const record = expectObject(item, label);
    expectClosedKeys(record, ["kind", "target", "value", "version"], label);
    const target = validateRecordRef(record["target"], `${label}.target`);
    if (record["kind"] !== target.kind) {
      invalid(`${label}.kind must match its target kind.`);
    }
    const version = validateUuidField(record["version"], `${label}.version`);
    const value = parseRecordValueForTarget(target, record["value"], `${label}.value`);
    const key = refKey(target);
    if (seen.has(key)) invalid(`Duplicate target ${key}.`);
    seen.add(key);
    records.push({ kind: target.kind, target, value, version } as StoredRecord);
  }
  const deleted: { target: RecordRef; expected: string }[] = [];
  for (const [index, item] of expectArray(object["deleted"], "snapshot.deleted").entries()) {
    const label = `snapshot.deleted[${index}]`;
    const guard = expectObject(item, label);
    expectClosedKeys(guard, ["target", "expected"], label);
    const target = validateRecordRef(guard["target"], `${label}.target`);
    if (!isRemovableRef(target)) invalid(`${label} cannot remove ${target.kind}.`);
    const expected = validateUuidField(guard["expected"], `${label}.expected`);
    const key = refKey(target);
    if (seen.has(key)) invalid(`Duplicate or conflicting target ${key}.`);
    seen.add(key);
    deleted.push({ target, expected });
  }
  return { generation, cursor, records, deleted };
}

function validateCompleteRecords(records: readonly StoredRecord[]): void {
  // Local backups can contain earlier drafts that a teacher must be able to archive.
  const groups = new Set<string>();
  for (const record of records) {
    if (record.kind !== "game") continue;
    const group = draftGroup(record.value);
    if (!group) continue;
    if (groups.has(group)) invalid("Duplicate group draft.");
    groups.add(group);
  }
  reviewBackup({
    format: "klasownia",
    version: 2,
    records: records.map(({ target, value }) => ({ target, value })),
  });
}

/** Check the final graph after all puts and removals, including both ends of a quick-list move. */
async function validateRelated(
  db: StorageDatabase,
  groups: Set<string>,
  tournaments: Set<string>,
  drafts: Set<string>,
) {
  for (const id of drafts) {
    const rows = await db.games
      .where("[value.data.stage+value.roster.classId]")
      .equals(["setup", id])
      .toArray();
    if (rows.filter((row) => !row.value.archived).length > 1) invalid("Duplicate group draft.");
  }
  if (!groups.size && !tournaments.size) return;
  const records: PortableRow[] = [];
  async function include(scope: ScopedRef) {
    for (const row of await findRows(db, scope)) {
      const { target, value } = storedFromRow(scope.kind, row);
      records.push({ target, value });
    }
  }
  if (groups.size) {
    for (const tool of TOOL_OWNERS) {
      const slot = await db.quicks.get(tool);
      if (slot?.value.groupId && groups.has(slot.value.groupId))
        records.push({ target: { kind: "quick", tool }, value: slot.value });
    }
    for (const groupId of groups) {
      for (const kind of GROUP_RECORD_KINDS) await include({ kind, groupId });
      await include({ kind: "profile", groupId });
    }
  }
  for (const tournamentId of tournaments) {
    for (const kind of ["play", "schedule", "occupancy", "score"] as const)
      await include({ kind, tournamentId });
  }
  reviewRelatedRecords(records);
}

function requireEnrolled(admin: StoreAdmin) {
  const backend = getStoreBackend(admin);
  if (backend.workspaceId === undefined) {
    throw new ValidationError("Sync requires an enrolled workspace profile.");
  }
  backend.assertOpen();
  return { ...backend, workspaceId: backend.workspaceId };
}

async function readRevision(db: StorageDatabase): Promise<number> {
  const row = await db.meta.get("workspace");
  if (!row || row.id !== "workspace" || !Number.isSafeInteger(row.revision) || row.revision < 0) {
    throw new GenerationMismatchError("Workspace metadata has an invalid revision.");
  }
  return row.revision;
}

function parseReplicaRow(value: unknown): ReplicaRow {
  const row = expectObject(value, "replica metadata");
  expectClosedKeys(row, ["id", "workspaceId", "cursor", "installed"], "replica metadata");
  if (row["id"] !== REPLICA_ROW_ID) invalid("Invalid replica metadata identifier.");
  if (typeof row["installed"] !== "boolean") invalid("Replica metadata installed must be boolean.");
  return {
    id: REPLICA_ROW_ID,
    workspaceId: validateUuidField(row["workspaceId"], "replica metadata workspaceId"),
    cursor: counter(row["cursor"], "replica metadata cursor"),
    installed: row["installed"],
  };
}

async function readReplicaRow(
  db: StorageDatabase,
  workspaceId: string,
): Promise<ReplicaRow | undefined> {
  const raw = await db.replica.get(REPLICA_ROW_ID);
  if (raw === undefined) return undefined;
  const row = parseReplicaRow(raw);
  if (row.workspaceId !== workspaceId) {
    throw new ValidationError("Replica metadata belongs to another workspace.");
  }
  return row;
}

async function ensureReplicaRow(db: StorageDatabase, workspaceId: string): Promise<ReplicaRow> {
  const existing = await readReplicaRow(db, workspaceId);
  if (existing) return existing;
  const created: ReplicaRow = {
    id: REPLICA_ROW_ID,
    workspaceId,
    cursor: 0,
    installed: false,
  };
  await db.replica.put(created);
  return created;
}

/** Never remove a damaged batch: without its targets a pull could overwrite unsent edits. */
export function parsePending(row: StoredPending, workspaceId: string, generation: string) {
  let decoded: unknown;
  try {
    decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(row.bytes));
  } catch {
    invalid("Unreadable pending request.");
  }
  const object = expectObject(decoded, "pending request");
  expectClosedKeys(
    object,
    ["workspaceId", "generation", "batchId", "guards", "changes", "gameBases"],
    "pending request",
  );
  const batchId = validateUuidField(object.batchId, "batchId");
  if (object.workspaceId !== workspaceId || batchId !== row.batchId)
    invalid("Wrong pending request identity.");
  if (validateGeneration(object.generation) !== generation) throw new GenerationMismatchError();
  const { guards, changes } = parsePlan(object);
  const updates = new Set<string>();
  for (const change of changes) {
    if (change.op === "put" && change.target.kind === "game" && change.expected !== "absent")
      updates.add(change.target.gameId);
  }
  if (object.gameBases !== undefined) {
    for (const entry of expectArray(object.gameBases, "gameBases")) {
      const base = expectObject(entry, "game base");
      expectClosedKeys(base, ["gameId", "value"], "game base");
      if (typeof base.gameId !== "string" || !updates.delete(base.gameId))
        invalid("Unmatched or duplicate game base.");
      parseGameValue(base.value, "game base", base.gameId);
    }
  }
  if (updates.size) invalid("Missing game base.");
  return { workspaceId, generation, batchId, guards, changes };
}

function scopeKeyForTarget(target: RecordRef): string {
  if ("groupId" in target) return `group:${target.groupId}`;
  switch (target.kind) {
    case "quick":
      return `quick:${target.tool}`;
    case "arrangement":
      return `arrangement:${target.arrangementId}`;
    case "game":
      return `game:${target.gameId}`;
    case "cabinet":
      return `cabinet:${target.cabinetId}`;
    case "play":
    case "schedule":
    case "occupancy":
    case "score":
      return `tournament:${target.tournamentId}`;
    case "timer":
      return "timer";
  }
}

async function collectDirtyScopes(
  db: StorageDatabase,
  targets: readonly RecordRef[],
): Promise<ReadonlySet<string>> {
  const scopes = new Set<string>();
  for (const target of targets) {
    scopes.add(scopeKeyForTarget(target));
    if ("groupId" in target) {
      const scopeRow = await db.scopes.get(target.groupId);
      const value = scopeRow?.value as { scope?: unknown; tool?: unknown } | undefined;
      if (value?.scope === "quick" && typeof value.tool === "string") {
        scopes.add(`quick:${value.tool}`);
      }
    } else if (target.kind === "game") {
      const game = await db.games.get(target.gameId);
      const group = game && draftGroup(game.value);
      if (group) scopes.add(`draft:${group}`);
    } else if (target.kind === "quick") {
      const quickRow = await db.quicks.get(target.tool);
      const value = quickRow?.value as { groupId?: unknown } | undefined;
      if (typeof value?.groupId === "string") scopes.add(`group:${value.groupId}`);
    }
  }
  return scopes;
}

async function markDirtyScopes(
  db: StorageDatabase,
  scopes: Iterable<string>,
  reason: string,
): Promise<void> {
  for (const scope of new Set(scopes)) {
    const row: DirtyScopeRow = { scope, reason };
    if (!(await db.dirtyScopes.get(scope))) await db.dirtyScopes.put(row);
  }
}

/** Create durable replica metadata when a fresh or legacy enrolled database opens. */
export async function ensureReplicaState(admin: StoreAdmin): Promise<ReplicaState> {
  const { db, generation, workspaceId, assertLifetime } = requireEnrolled(admin);
  return db.transaction("rw", [db.meta, db.replica], async () => {
    await assertLifetime();
    const row = await ensureReplicaRow(db, workspaceId);
    return {
      workspaceId,
      generation,
      cursor: row.cursor,
      installed: row.installed,
    };
  });
}

/** Return the workspace binding synchronously for cross-tab lock names. */
export function replicaWorkspaceId(admin: StoreAdmin): string {
  return requireEnrolled(admin).workspaceId;
}

export async function readReplicaState(admin: StoreAdmin): Promise<ReplicaState> {
  return ensureReplicaState(admin);
}

/** A missing or invalid revision can hide a row from the index. It still blocks erasure. */
export async function hasPending(admin: StoreAdmin): Promise<boolean> {
  const { db, assertLifetime } = requireEnrolled(admin);
  return db.transaction("r", [db.meta, db.pending], async () => {
    await assertLifetime();
    return (await db.pending.count()) > 0;
  });
}

/** Read the local revision and queue head together so another tab cannot acknowledge between reads. */
export async function readDeliveryHead(admin: StoreAdmin) {
  const { db, generation, workspaceId, assertLifetime } = requireEnrolled(admin);
  return db.transaction("r", [db.meta, db.replica, db.pending], async () => {
    await assertLifetime();
    const row = await readReplicaRow(db, workspaceId);
    const revision = await readRevision(db);
    const count = await db.pending.count();
    const ordered = db.pending.where("revision").between(1, revision, true, true);
    if (count && (!revision || (await ordered.count()) !== count))
      invalid("Invalid pending revision.");
    const head = count ? await ordered.first() : undefined;
    if (count && !Number.isSafeInteger(head?.revision)) invalid("Invalid pending revision.");
    return {
      workspaceId,
      generation,
      cursor: row?.cursor ?? 0,
      installed: row?.installed ?? false,
      revision,
      head,
    };
  });
}

export async function hasDirtyReplicaScopes(admin: StoreAdmin): Promise<boolean> {
  const { db, assertLifetime } = requireEnrolled(admin);
  return db.transaction("r", [db.meta, db.dirtyScopes], async () => {
    await assertLifetime();
    return (await db.dirtyScopes.count()) > 0;
  });
}

/** Replace or enroll the complete replica from an authorized server snapshot. */
export async function installReplicaSnapshot(
  admin: StoreAdmin,
  input: ReplicaSnapshot,
  expectedRevisionInput?: number,
): Promise<void> {
  const snapshot = parseSnapshot(input);
  validateCompleteRecords(snapshot.records);
  const expectedRevision =
    expectedRevisionInput === undefined
      ? undefined
      : counter(expectedRevisionInput, "expectedRevision");
  const { db, generation, workspaceId, assertLifetime } = requireEnrolled(admin);
  await db.transaction("rw", db.tables, async () => {
    await assertLifetime();
    const revision = await readRevision(db);
    if (expectedRevision !== undefined && revision !== expectedRevision) {
      throw new ValidationError(
        `Workspace revision does not match (expected ${expectedRevision}, current ${revision}).`,
      );
    }
    const replica = await ensureReplicaRow(db, workspaceId);
    if (replica.installed && snapshot.generation === generation) {
      if (snapshot.cursor < replica.cursor) {
        throw new ValidationError("Snapshot cursor cannot move backwards within a generation.");
      }
    }
    if (revision >= Number.MAX_SAFE_INTEGER) {
      throw new ValidationError("Workspace revision cannot advance past Number.MAX_SAFE_INTEGER.");
    }
    const nextRevision = revision + 1;
    if (
      expectedRevision === undefined &&
      ((await db.pending.count()) || (await db.dirtyScopes.count()))
    )
      invalid("Replacing unsent edits requires a reviewed revision.");
    await db.pending.clear();
    await db.dirtyScopes.clear();
    for (const kind of recordKinds) {
      await targetTable(db, kind).clear();
    }
    await db.tombstones.clear();
    for (const deleted of snapshot.deleted) {
      await db.tombstones.put({
        key: refKey(deleted.target),
        version: deleted.expected,
        revision: nextRevision,
      });
    }
    for (const record of snapshot.records) {
      await targetTable(db, record.kind).put(makeRow(record.target, record.value, record.version));
    }
    await db.meta.put({ id: "generation", generation: snapshot.generation });
    await db.meta.put({ id: "workspace", revision: nextRevision });
    await db.replica.put({
      id: REPLICA_ROW_ID,
      workspaceId,
      cursor: snapshot.cursor,
      installed: true,
    });
  });
}

/** Remove the oldest pending batch after its exact bytes were acknowledged. */
export async function acknowledgeReplicaPending(
  admin: StoreAdmin,
  batchIdInput: string,
): Promise<boolean> {
  const batchId = validateUuidField(batchIdInput, "batchId");
  const { db, assertLifetime } = requireEnrolled(admin);
  return db.transaction("rw", [db.meta, db.pending], async () => {
    await assertLifetime();
    if (!(await db.pending.get(batchId))) return false;
    await db.pending.delete(batchId);
    return true;
  });
}

/** Quarantine one rejected batch and only its transitive expected-token descendants. */
export async function quarantineReplicaPending(
  admin: StoreAdmin,
  batchIdInput: string,
  reason: string,
): Promise<readonly string[]> {
  const batchId = validateUuidField(batchIdInput, "batchId");
  const { db, generation, workspaceId, assertLifetime } = requireEnrolled(admin);
  return db.transaction(
    "rw",
    [db.meta, db.pending, db.dirtyScopes, db.scopes, db.quicks, db.games],
    async () => {
      await assertLifetime();
      const rows = await db.pending.orderBy("revision").toArray();
      if (rows.length !== (await db.pending.count())) invalid("Invalid pending revision.");
      if (!rows.some((row) => row.batchId === batchId)) return [];
      const selected = new Set<string>();
      const targets: RecordRef[] = [];
      // Versions can only refer to earlier commits in revision order.
      for (const row of rows) {
        const { guards, changes } = parsePending(row, workspaceId, generation);
        if (
          row.batchId !== batchId &&
          ![...guards, ...changes].some((item) => selected.has(item.expected))
        )
          continue;
        selected.add(row.batchId);
        for (const change of changes) targets.push(change.target);
      }
      await markDirtyScopes(db, await collectDirtyScopes(db, targets), reason);
      await db.pending.bulkDelete([...selected]);
      return [...selected];
    },
  );
}

/** Apply one complete delta and advance the durable cursor in the same transaction. */
export async function applyReplicaPull(
  admin: StoreAdmin,
  baseGeneration: string,
  baseCursor: number,
  input: unknown,
  baseRevision?: number,
): Promise<PullApplyResult> {
  const expectedGeneration = validateGeneration(baseGeneration);
  const expectedCursor = counter(baseCursor, "pull cursor");
  const expectedRevision =
    baseRevision === undefined ? undefined : counter(baseRevision, "base revision");
  const snapshot = parseSnapshot(input);
  if (snapshot.generation !== expectedGeneration) throw new GenerationMismatchError();
  const { db, generation, workspaceId, assertLifetime } = requireEnrolled(admin);
  return db.transaction("rw", db.tables, async () => {
    await assertLifetime();
    const replica = await readReplicaRow(db, workspaceId);
    if (!replica || !replica.installed) {
      throw new ValidationError("Replica snapshot is not installed.");
    }
    if (snapshot.generation !== generation) throw new GenerationMismatchError();
    if (replica.cursor !== expectedCursor) return "stale";
    const hasChanges = snapshot.records.length > 0 || snapshot.deleted.length > 0;
    if (snapshot.cursor < expectedCursor) {
      throw new ValidationError("Pull cursor cannot move backwards.");
    }
    if (hasChanges && snapshot.cursor === expectedCursor) {
      throw new ValidationError("A pull with changes must advance the cursor.");
    }
    const revision = await readRevision(db);
    if (expectedRevision !== undefined && revision !== expectedRevision) return "stale";
    if ((await db.pending.count()) > 0) return "pending";
    if (revision >= Number.MAX_SAFE_INTEGER) {
      throw new ValidationError("Workspace revision cannot advance past Number.MAX_SAFE_INTEGER.");
    }
    const nextRevision = revision + 1;
    if (!hasChanges && snapshot.cursor === expectedCursor) return "applied";
    const dirty = new Set(
      (await db.dirtyScopes.count())
        ? (await db.dirtyScopes.toArray()).map((row) => row.scope)
        : [],
    );
    const expandedDirty = new Set<string>();
    const incomingDrafts = new Map<string, string>();
    for (const record of snapshot.records) {
      if (record.kind === "game") {
        const group = draftGroup(record.value);
        if (group) incomingDrafts.set(`draft:${group}`, record.target.gameId);
      } else if (record.kind === "quick") {
        const value = record.value;
        if (dirty.has(`quick:${record.target.tool}`) && value.groupId) {
          const scope = `group:${value.groupId}`;
          if (!dirty.has(scope)) {
            dirty.add(scope);
            expandedDirty.add(scope);
          }
        }
      } else if (record.kind === "scope") {
        const value = record.value;
        if (value.scope === "quick") {
          const scope = `group:${record.target.groupId}`;
          if (dirty.has(`quick:${value.tool}`) && !dirty.has(scope)) {
            dirty.add(scope);
            expandedDirty.add(scope);
          }
        }
      }
    }
    // A conflicting move keeps the old local slot occupied. Follow moves in either
    // record order; Set iteration visits newly added slots and stops at cycles.
    for (const slot of dirty) {
      const gameId = incomingDrafts.get(slot);
      if (!gameId || dirty.has(`game:${gameId}`)) continue;
      const scopes = await collectDirtyScopes(db, [{ kind: "game", gameId }]);
      for (const scope of scopes) {
        if (dirty.has(scope)) continue;
        dirty.add(scope);
        expandedDirty.add(scope);
      }
    }
    for (const scope of expandedDirty) {
      await db.dirtyScopes.put({ scope, reason: "related conflict" });
    }
    const groups = new Set<string>();
    const tournaments = new Set<string>();
    const drafts = new Set<string>();
    for (const record of snapshot.records) {
      if (dirty.has(scopeKeyForTarget(record.target))) continue;
      if ("groupId" in record.target) groups.add(record.target.groupId);
      if ("tournamentId" in record.target) tournaments.add(record.target.tournamentId);
      if (record.kind === "game") {
        const group = draftGroup(record.value);
        if (group) drafts.add(group);
      } else if (record.kind === "quick") {
        const previous = await db.quicks.get(record.target.tool);
        if (previous?.value.groupId) groups.add(previous.value.groupId);
        if (record.value.groupId) groups.add(record.value.groupId);
      }
      await targetTable(db, record.kind).put(makeRow(record.target, record.value, record.version));
      await db.tombstones.delete(refKey(record.target));
    }
    for (const deleted of snapshot.deleted) {
      if (dirty.has(scopeKeyForTarget(deleted.target))) continue;
      if ("groupId" in deleted.target) groups.add(deleted.target.groupId);
      const key = refKey(deleted.target);
      await targetTable(db, deleted.target.kind).delete(primaryKeyOf(deleted.target));
      await db.tombstones.put({
        key,
        version: deleted.expected,
        revision: nextRevision,
      });
    }
    await validateRelated(db, groups, tournaments, drafts);
    await db.meta.put({ id: "workspace", revision: nextRevision });
    if (snapshot.cursor !== replica.cursor) {
      await db.replica.put({
        id: REPLICA_ROW_ID,
        workspaceId,
        cursor: snapshot.cursor,
        installed: true,
      });
    }
    return "applied";
  });
}

/** Wake delivery whenever the durable outbox or dirty scope set changes. */
export function watchReplicaPending(admin: StoreAdmin, listener: () => void): () => void {
  const backend = getStoreBackend(admin);
  if (backend.workspaceId === undefined) return () => {};
  let active = true;
  let initialized = false;
  let last = "";
  const { db } = backend;
  const subscription = liveQuery(() =>
    db.transaction("r", [db.meta, db.pending, db.dirtyScopes], async () => {
      await backend.assertLifetime();
      const head = await db.pending.orderBy("revision").first();
      return `${head?.batchId ?? ""}:${await db.pending.count()}:${await db.dirtyScopes.count()}`;
    }),
  ).subscribe({
    next: (value) => {
      if (!active) return;
      if (!initialized) {
        initialized = true;
        last = value;
        return;
      }
      if (value === last) return;
      last = value;
      listener();
    },
    error: () => {
      if (active && initialized) listener();
    },
  });
  return () => {
    active = false;
    subscription.unsubscribe();
  };
}
