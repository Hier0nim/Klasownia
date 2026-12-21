import type { IndexableType, Table } from "dexie";
import { GenerationMismatchError } from "./errors.ts";
import type { StorageDatabase, TargetTableName } from "./schema.ts";
import { TIMER_ROW_ID } from "./schema.ts";
import type { RecordKind, RecordRef, RefOf, ScopedRef, StoredRecordFor } from "./types.ts";
import { isCanonicalUuid, refFieldValue, refFieldsOf } from "../classroom/records.ts";

export type LooseRow = Record<string, unknown>;

const tableNames: { readonly [K in RecordKind]: TargetTableName } = {
  scope: "scopes",
  lifecycle: "lifecycles",
  name: "names",
  membership: "memberships",
  order: "orders",
  session: "sessions",
  profile: "profiles",
  quick: "quicks",
  draw: "draws",
  division: "divisions",
  arrangement: "arrangements",
  game: "games",
  cabinet: "cabinets",
  play: "plays",
  schedule: "schedules",
  occupancy: "occupancies",
  score: "scores",
  timer: "timers",
};

export const recordKinds = Object.keys(tableNames) as RecordKind[];

export function requireStoredVersion(value: unknown, label: string): string {
  if (!isCanonicalUuid(value)) {
    throw new GenerationMismatchError(`${label} has an invalid version.`);
  }
  return value;
}

export function targetTable(db: StorageDatabase, kind: RecordKind): Table<LooseRow, IndexableType> {
  return db.table<LooseRow, IndexableType>(tableNames[kind]);
}

export function primaryKeyOf(ref: RecordRef): IndexableType {
  const fields = refFieldsOf(ref.kind);
  if (fields.length === 0) {
    return TIMER_ROW_ID;
  }
  const first = refFieldValue(ref, fields[0]!);
  if (fields.length === 1) {
    return first;
  }
  return [first, refFieldValue(ref, fields[1]!)] as IndexableType;
}

export async function getRow(db: StorageDatabase, ref: RecordRef): Promise<LooseRow | undefined> {
  return targetTable(db, ref.kind).get(primaryKeyOf(ref));
}

export async function findRows(
  db: StorageDatabase,
  scope: ScopedRef,
): Promise<readonly LooseRow[]> {
  if (scope.kind === "arrangement" || scope.kind === "game" || scope.kind === "cabinet")
    return targetTable(db, scope.kind).toArray();
  if (scope.kind === "quick") {
    const rows = await targetTable(db, "quick").toArray();
    return rows.sort((left, right) => String(left["tool"]).localeCompare(String(right["tool"])));
  }
  const fields = refFieldsOf(scope.kind);
  const table = targetTable(db, scope.kind);
  if (fields.length === 0) {
    const row = await table.get(TIMER_ROW_ID);
    return row ? [row] : [];
  }
  const ownerField = fields[0]!;
  const ownerId = refFieldValue(scope, ownerField);
  if (fields.length === 1) {
    const row = await table.get(ownerId);
    return row ? [row] : [];
  }
  return await table.where(ownerField).equals(ownerId).sortBy(fields[1]!);
}

export function makeRow(ref: RecordRef, value: unknown, version: string): LooseRow {
  const row: Record<string, unknown> = { value, version };
  const fields = refFieldsOf(ref.kind);
  if (fields.length === 0) {
    row["id"] = TIMER_ROW_ID;
  }
  for (const field of fields) {
    row[field] = refFieldValue(ref, field);
  }
  return row;
}

function refFromRow<K extends RecordKind>(kind: K, row: LooseRow): RefOf<K> {
  const ref: Record<string, unknown> = { kind };
  for (const field of refFieldsOf(kind)) {
    ref[field] = row[field];
  }
  return ref as unknown as RefOf<K>;
}

export function storedFromRow<K extends RecordKind>(kind: K, row: LooseRow): StoredRecordFor<K> {
  return {
    kind,
    target: refFromRow(kind, row),
    value: row["value"] as StoredRecordFor<K>["value"],
    version: requireStoredVersion(row["version"], "Stored record"),
  } as unknown as StoredRecordFor<K>;
}
