import { liveQuery } from "dexie";
import { reviewBackup } from "../classroom/backup.ts";
import {
  assertDenseList,
  cloneJsonValue,
  draftGroup,
  expectClosedKeys,
  expectObject,
  parseRecordValueForTarget,
  refKey,
  validateRecordRef,
  validateUuidField,
} from "../classroom/records.ts";
import { GenerationMismatchError, ValidationError } from "./errors.ts";
import type { DirtyScopeRow, ReplicaRow, StorageDatabase } from "./schema.ts";
import { getStoreBackend } from "./store.ts";
import { makeRow, primaryKeyOf, recordKinds, storedFromRow, targetTable } from "./targets.ts";
import type {
  GameRecord,
  JsonValue,
  RecordGuard,
  RecordRef,
  StoreAdmin,
  StoredPending,
  StoredRecord,
} from "./types.ts";
import { validateGeneration } from "./validation.ts";

export const REPLICA_ROW_ID = "replica";

export interface ReplicaSnapshot {
  readonly generation: string;
  readonly cursor: number;
  readonly records: readonly StoredRecord[];
  readonly deleted: readonly RecordGuard[];
}

export interface ReplicaState {
  readonly workspaceId: string;
  readonly generation: string;
  readonly cursor: number;
  readonly installed: boolean;
}

interface ParsedRecord {
  readonly kind: StoredRecord["kind"];
  readonly target: RecordRef;
  readonly value: unknown;
  readonly version: string;
}

interface ParsedDeleted {
  readonly target: RecordRef;
  readonly expected: string;
}

interface ParsedSnapshot {
  readonly generation: string;
  readonly cursor: number;
  readonly records: readonly ParsedRecord[];
  readonly deleted: readonly ParsedDeleted[];
}

interface PendingDetails {
  readonly expected: ReadonlySet<string>;
  readonly targets: readonly RecordRef[];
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

function parseSnapshot(input: unknown): ParsedSnapshot {
  const object = expectObject(input, "snapshot");
  expectClosedKeys(object, ["generation", "cursor", "records", "deleted"], "snapshot");
  const generation = validateGeneration(object["generation"]);
  const cursor = counter(object["cursor"], "snapshot.cursor");
  const seen = new Set<string>();
  const records: ParsedRecord[] = [];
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
    records.push({ kind: target.kind, target, value, version });
  }
  const deleted: ParsedDeleted[] = [];
  for (const [index, item] of expectArray(object["deleted"], "snapshot.deleted").entries()) {
    const label = `snapshot.deleted[${index}]`;
    const guard = expectObject(item, label);
    expectClosedKeys(guard, ["target", "expected"], label);
    const target = validateRecordRef(guard["target"], `${label}.target`);
    const expected = validateUuidField(guard["expected"], `${label}.expected`);
    const key = refKey(target);
    if (seen.has(key)) invalid(`Duplicate or conflicting target ${key}.`);
    seen.add(key);
    deleted.push({ target, expected });
  }
  return { generation, cursor, records, deleted };
}

function validateCompleteRecords(records: readonly ParsedRecord[]): void {
  // Local backups can contain earlier drafts that a teacher must be able to archive.
  const groups = new Set<string>();
  for (const record of records) {
    if (record.kind !== "game") continue;
    const group = draftGroup(record.value as GameRecord);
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

async function validateLiveState(db: StorageDatabase): Promise<void> {
  const records: ParsedRecord[] = [];
  for (const kind of recordKinds) {
    for (const row of await targetTable(db, kind).toArray()) {
      const { target, value, version } = storedFromRow(kind, row);
      records.push({ kind, target, value, version });
    }
  }
  validateCompleteRecords(records);
}

function requireEnrolled(admin: StoreAdmin) {
  const backend = getStoreBackend(admin);
  if (backend.workspaceId === undefined) {
    throw new ValidationError("Sync requires an enrolled workspace profile.");
  }
  return {
    db: backend.db,
    generation: backend.generation,
    workspaceId: backend.workspaceId,
    assertOpen: () => backend.assertOpen(),
  };
}

async function requireMetaGeneration(db: StorageDatabase, generation: string): Promise<void> {
  const row = await db.meta.get("generation");
  if (!row || row.id !== "generation" || row.generation !== generation) {
    throw new GenerationMismatchError();
  }
  validateGeneration(row.generation);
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

function parsePendingDetails(row: StoredPending): PendingDetails {
  const expected = new Set<string>();
  const targets: RecordRef[] = [];
  try {
    const decoded: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(row.bytes),
    );
    if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
      return { expected, targets };
    }
    const object = decoded as Record<string, unknown>;
    for (const field of ["guards", "changes"]) {
      const items = object[field];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
        const entry = item as Record<string, unknown>;
        const token = entry["expected"];
        if (typeof token === "string" && token !== "absent") expected.add(token);
        if (field === "changes" && entry["target"] !== undefined) {
          try {
            targets.push(validateRecordRef(entry["target"], "pending target"));
          } catch {
            // A malformed pending target still quarantines with the batch.
          }
        }
      }
    }
  } catch {
    // Corrupt bytes can still be quarantined using the batch identity alone.
  }
  return { expected, targets };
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

function encodePendingRecovery(row: StoredPending, reason: string): JsonValue {
  let payload: JsonValue;
  try {
    const decoded: unknown = JSON.parse(new TextDecoder().decode(row.bytes));
    payload = cloneJsonValue(decoded, "Quarantined pending payload");
  } catch {
    payload = { bytes: Array.from(row.bytes) };
  }
  return { kind: "pending-batch", batchId: row.batchId, reason, payload };
}

async function quarantineRows(
  db: StorageDatabase,
  workspaceId: string,
  rows: readonly StoredPending[],
  reason: string,
): Promise<void> {
  for (const row of rows) {
    let key = row.batchId;
    if (await db.recoveries.get(key)) {
      do {
        key = validateUuidField(crypto.randomUUID(), "recovery key");
      } while (await db.recoveries.get(key));
    }
    await db.recoveries.put({
      key,
      owner: workspaceId,
      value: encodePendingRecovery(row, reason),
      version: key,
    });
    await db.pending.delete(row.batchId);
  }
}

/** Create durable replica metadata when a fresh or legacy enrolled database opens. */
export async function ensureReplicaState(admin: StoreAdmin): Promise<ReplicaState> {
  const { db, generation, workspaceId, assertOpen } = requireEnrolled(admin);
  assertOpen();
  return db.transaction("rw", [db.meta, db.replica], async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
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
  const backend = getStoreBackend(admin);
  if (backend.workspaceId === undefined) {
    throw new ValidationError("Sync requires an enrolled workspace profile.");
  }
  backend.assertOpen();
  return backend.workspaceId;
}

export async function readReplicaState(admin: StoreAdmin): Promise<ReplicaState> {
  return ensureReplicaState(admin);
}

/** Read the local revision and queue head together so another tab cannot acknowledge between reads. */
export async function readDeliveryHead(admin: StoreAdmin) {
  const { db, generation, workspaceId, assertOpen } = requireEnrolled(admin);
  return db.transaction("r", [db.meta, db.replica, db.pending], async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
    const row = await readReplicaRow(db, workspaceId);
    return {
      workspaceId,
      generation,
      cursor: row?.cursor ?? 0,
      installed: row?.installed ?? false,
      revision: await readRevision(db),
      head: await db.pending.orderBy("revision").first(),
    };
  });
}

export async function hasDirtyReplicaScopes(admin: StoreAdmin): Promise<boolean> {
  const { db, generation, assertOpen } = requireEnrolled(admin);
  assertOpen();
  return db.transaction("r", [db.meta, db.dirtyScopes], async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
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
  const { db, generation, workspaceId, assertOpen } = requireEnrolled(admin);
  assertOpen();
  await db.transaction("rw", db.tables, async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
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
    // A reviewed replacement resolves rejected writes. Keep independent editor drafts.
    const recoveries = await db.recoveries.where("owner").equals(workspaceId).toArray();
    for (const { key, value } of recoveries) {
      if (value && typeof value === "object" && "kind" in value && value.kind === "pending-batch")
        await db.recoveries.delete(key);
    }
    if (expectedRevision !== undefined) {
      await db.pending.clear();
    } else {
      const pendingRows = await db.pending.orderBy("revision").toArray();
      await quarantineRows(
        db,
        workspaceId,
        pendingRows.map((row) => ({
          batchId: row.batchId,
          bytes: new Uint8Array(row.bytes),
          revision: row.revision,
        })),
        "replacement",
      );
    }
    await db.dirtyScopes.clear();
    await db.shadows.clear();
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
  const { db, generation, assertOpen } = requireEnrolled(admin);
  assertOpen();
  return db.transaction("rw", [db.meta, db.pending], async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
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
  const { db, generation, workspaceId, assertOpen } = requireEnrolled(admin);
  assertOpen();
  return db.transaction(
    "rw",
    [db.meta, db.pending, db.recoveries, db.dirtyScopes, db.scopes, db.quicks, db.games],
    async () => {
      assertOpen();
      await requireMetaGeneration(db, generation);
      const rows = await db.pending.orderBy("revision").toArray();
      if (!rows.some((row) => row.batchId === batchId)) return [];
      const details = new Map<string, PendingDetails>();
      for (const row of rows) details.set(row.batchId, parsePendingDetails(row));
      const selected = new Set<string>([batchId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const row of rows) {
          if (selected.has(row.batchId)) continue;
          const expected = details.get(row.batchId)?.expected;
          if (expected && [...expected].some((token) => selected.has(token))) {
            selected.add(row.batchId);
            grew = true;
          }
        }
      }
      const selectedRows = rows.filter((row) => selected.has(row.batchId));
      const targets: RecordRef[] = [];
      for (const row of selectedRows) {
        targets.push(...(details.get(row.batchId)?.targets ?? []));
      }
      await markDirtyScopes(db, await collectDirtyScopes(db, targets), reason);
      const pending = selectedRows.map((row) => ({
        batchId: row.batchId,
        bytes: new Uint8Array(row.bytes),
        revision: row.revision,
      }));
      await quarantineRows(db, workspaceId, pending, reason);
      return pending.map((row) => row.batchId);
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
  const { db, generation, workspaceId, assertOpen } = requireEnrolled(admin);
  assertOpen();
  return db.transaction("rw", db.tables, async () => {
    assertOpen();
    await requireMetaGeneration(db, generation);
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
    const dirty = new Set((await db.dirtyScopes.toArray()).map((row) => row.scope));
    const expandedDirty = new Set<string>();
    const incomingDrafts = new Map<string, string>();
    for (const record of snapshot.records) {
      if (record.target.kind === "game") {
        const group = draftGroup(record.value as GameRecord);
        if (group) incomingDrafts.set(`draft:${group}`, record.target.gameId);
      } else if (record.target.kind === "quick") {
        const value = record.value as { groupId?: unknown };
        if (dirty.has(`quick:${record.target.tool}`) && typeof value.groupId === "string") {
          const scope = `group:${value.groupId}`;
          if (!dirty.has(scope)) {
            dirty.add(scope);
            expandedDirty.add(scope);
          }
        }
      } else if (record.target.kind === "scope") {
        const value = record.value as { scope?: unknown; tool?: unknown };
        if (value.scope === "quick" && typeof value.tool === "string") {
          const scope = `group:${record.target.groupId}`;
          if (dirty.has(`quick:${value.tool}`) && !dirty.has(scope)) {
            dirty.add(scope);
            expandedDirty.add(scope);
          }
        }
      }
    }
    // A shadowed move keeps the old local slot occupied. Follow moves in either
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
    let visibleChanged = false;
    for (const record of snapshot.records) {
      const key = refKey(record.target);
      if (dirty.has(scopeKeyForTarget(record.target))) {
        await db.shadows.put({
          key,
          target: record.target,
          status: "present",
          value: structuredClone(record.value),
          version: record.version,
        });
        continue;
      }
      visibleChanged = true;
      await targetTable(db, record.kind).put(makeRow(record.target, record.value, record.version));
      await db.tombstones.delete(key);
    }
    for (const deleted of snapshot.deleted) {
      const key = refKey(deleted.target);
      if (dirty.has(scopeKeyForTarget(deleted.target))) {
        await db.shadows.put({
          key,
          target: deleted.target,
          status: "deleted",
          version: deleted.expected,
        });
        continue;
      }
      visibleChanged = true;
      await targetTable(db, deleted.target.kind).delete(primaryKeyOf(deleted.target));
      await db.tombstones.put({
        key,
        version: deleted.expected,
        revision: nextRevision,
      });
    }
    if (visibleChanged) await validateLiveState(db);
    if (hasChanges || snapshot.cursor !== replica.cursor) {
      await db.meta.put({ id: "workspace", revision: nextRevision });
    }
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
  const subscription = liveQuery(async () => {
    const head = await backend.db.pending.orderBy("revision").first();
    return `${head?.batchId ?? ""}:${await backend.db.pending.count()}:${await backend.db.dirtyScopes.count()}`;
  }).subscribe({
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
