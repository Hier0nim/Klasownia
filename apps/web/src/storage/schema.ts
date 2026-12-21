import { Dexie, type Table, type Transaction } from "dexie";
import { TOOL_OWNERS } from "./types.ts";
import type { ToolOwner } from "./types.ts";
import { initialQuickValue, initialTimerValue } from "../classroom/records.ts";
import type {
  RecordKind,
  RecordRef,
  RefOf,
  StoredPending,
  StoredRecovery,
  StoredRecordFor,
} from "./types.ts";

export interface RevisionRow {
  readonly id: "workspace";
  readonly revision: number;
}

export interface GenerationRow {
  readonly id: "generation";
  readonly generation: string;
}

export type MetaRow = RevisionRow | GenerationRow;

export type RowFor<K extends RecordKind> = Omit<RefOf<K>, "kind"> & {
  readonly value: StoredRecordFor<K>["value"];
  readonly version: string;
};

export interface BatchReservationRow {
  readonly batchId: string;
}

export interface TombstoneRow {
  readonly key: string;
  readonly version: string;
  readonly revision: number;
}

/** Single durable sync metadata row for an enrolled replica. */
export interface ReplicaRow {
  readonly id: "replica";
  readonly workspaceId: string;
  readonly cursor: number;
  readonly installed: boolean;
}

/** Durable scope whose visible local records diverge from server pulls until replacement. */
export interface DirtyScopeRow {
  readonly scope: string;
  readonly reason: string;
}

/** Latest authoritative server version for a record in a dirty scope. */
export type ShadowRow =
  | {
      readonly key: string;
      readonly target: RecordRef;
      readonly status: "present";
      readonly value: unknown;
      readonly version: string;
    }
  | {
      readonly key: string;
      readonly target: RecordRef;
      readonly status: "deleted";
      readonly version: string;
    };

/** Version 1 stores kept so existing integration databases upgrade in place. */
export const storageSchemaV1 = {
  meta: "id",
  scopes: "groupId",
  lifecycles: "groupId",
  memberships: "groupId",
  sessions: "groupId",
  profiles: "[groupId+participantId], groupId",
  draws: "groupId",
  plays: "tournamentId",
  schedules: "tournamentId",
  occupancies: "tournamentId",
  scores: "[tournamentId+matchId], tournamentId",
  recoveries: "key, owner",
  pending: "batchId, revision",
  batches: "batchId",
  tombstones: "key",
  timers: "id",
  names: "groupId",
  orders: "groupId",
  quicks: "tool",
  divisions: "groupId",
  arrangements: "arrangementId",
} as const;

/** Thin static Dexie schema map: primary key first, then explicit indexes used by scoped reads. */
export const storageSchema = {
  ...storageSchemaV1,
  games: "gameId",
  cabinets: "cabinetId",
} as const;
/** Version 3 adds durable replica metadata without changing existing tables. */
export const storageSchemaV3 = {
  ...storageSchema,
  replica: "id",
} as const;
/** Version 4 adds durable dirty scope markers and shadowed server records. */
export const storageSchemaV4 = {
  ...storageSchemaV3,
  dirtyScopes: "scope",
  shadows: "key",
} as const;
export const TIMER_ROW_ID = "workspace";
export type TargetTableName = Exclude<
  keyof typeof storageSchema,
  "meta" | "batches" | "pending" | "recoveries" | "tombstones"
>;

/** Seed metadata and every singleton in the same creation transaction. */
export async function initializeWorkspace(tx: Transaction, generation: string): Promise<void> {
  await tx.table<MetaRow, string>("meta").bulkPut([
    { id: "generation", generation },
    { id: "workspace", revision: 0 },
  ]);
  await tx.table("timers").put({
    id: TIMER_ROW_ID,
    value: initialTimerValue(),
    version: generation,
  });
  await tx.table("quicks").bulkPut(
    TOOL_OWNERS.map((tool) => ({
      tool,
      value: initialQuickValue(),
      version: generation,
    })),
  );
}

export interface StorageDatabaseOptions {
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

export class StorageDatabase extends Dexie {
  declare meta: Table<MetaRow, string>;
  declare scopes: Table<RowFor<"scope">, string>;
  declare lifecycles: Table<RowFor<"lifecycle">, string>;
  declare names: Table<RowFor<"name">, string>;
  declare memberships: Table<RowFor<"membership">, string>;
  declare orders: Table<RowFor<"order">, string>;
  declare sessions: Table<RowFor<"session">, string>;
  declare profiles: Table<RowFor<"profile">, [string, string]>;
  declare quicks: Table<RowFor<"quick">, ToolOwner>;
  declare draws: Table<RowFor<"draw">, string>;
  declare divisions: Table<RowFor<"division">, string>;
  declare arrangements: Table<RowFor<"arrangement">, string>;
  declare games: Table<RowFor<"game">, string>;
  declare cabinets: Table<RowFor<"cabinet">, string>;
  declare plays: Table<RowFor<"play">, string>;
  declare schedules: Table<RowFor<"schedule">, string>;
  declare occupancies: Table<RowFor<"occupancy">, string>;
  declare scores: Table<RowFor<"score">, [string, string]>;
  declare timers: Table<RowFor<"timer"> & { readonly id: string }, string>;
  declare recoveries: Table<StoredRecovery, string>;
  declare pending: Table<StoredPending, string>;
  declare batches: Table<BatchReservationRow, string>;
  declare tombstones: Table<TombstoneRow, string>;
  declare replica: Table<ReplicaRow, string>;
  declare dirtyScopes: Table<DirtyScopeRow, string>;
  declare shadows: Table<ShadowRow, string>;

  constructor(name: string, options: StorageDatabaseOptions = {}) {
    super(name, {
      // Query cache is disabled so every read and guard check observes durable IndexedDB state.
      cache: "disabled",
      chromeTransactionDurability: "strict",
      ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
      ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
    });
    this.version(1).stores(storageSchemaV1);
    this.version(2).stores(storageSchema);
    this.version(3).stores(storageSchemaV3);
    this.version(4).stores(storageSchemaV4);
    this.version(5).stores({ games: "gameId, [value.data.stage+value.roster.classId]" });
  }
}
