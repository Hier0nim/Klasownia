import type { ActivityHeader, LockerSession, Roster, Tournament } from "../app/workspace-schema.ts";
import type { CabinetSet } from "../features/ocenomat/types.ts";

/** JSON-safe local recovery data stored beside records in the same transaction. */
export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export const TOOL_OWNERS = ["losik", "sklady", "gramy", "ocenomat"] as const;
export type ToolOwner = (typeof TOOL_OWNERS)[number];

/** Group scope slot. Values are descriptive labels; storage validates only the closed shape. */
export type GroupScope = "quick" | "named" | "class";

export interface ScopeRecord {
  readonly scope: GroupScope;
  /** Feature scope owner. Low-level storage validates shape only; the domain module enforces tool names. */
  readonly tool: string | null;
}

/** Independent group name slot. Quick lists stay unnamed until named or promoted. */
export interface NameRecord {
  readonly name: string | null;
}

/** Exact roster order, separate from the membership set and its version. */
export interface OrderRecord {
  readonly participantIds: readonly string[];
}

/** Workspace-level quick pointer for one participant tool. */
export interface QuickRecord {
  readonly groupId: string | null;
}

export type LifecycleState = "active" | "archived";

export interface LifecycleRecord {
  readonly state: LifecycleState;
}

export interface MembershipRecord {
  readonly participantIds: readonly string[];
}

export interface SessionRecord {
  readonly absentIds: readonly string[];
  readonly guestIds: readonly string[];
}

/** Canonical lowercase UUIDs identify profiles and their owning group. Label is an immutable ordinal. */
export interface ProfileRecord {
  readonly displayName: string;
  /** Positive integer discriminator unique within the group, independent of displayName. */
  readonly label: number;
  readonly guest: boolean;
}

/** Older team captures and draw records may omit guest status. */
export interface CapturedProfile {
  readonly guest?: boolean;
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
}

/** A draw slot is present even when empty and carries the slot version in its row. */
export type DrawRecord =
  | { readonly status: "empty" }
  | {
      readonly status: "realized";
      readonly winnerId: string | null;
      readonly queue: readonly string[];
      readonly noRepeat: number;
      /** Saved picker mode. Older records omit it and default to single. */
      readonly mode?: "single" | "queue";
      /** Completed queue turns in order. Older records omit it. */
      readonly served?: readonly string[];
      /** Current round only. Absence does not reset a pupil's turn. */
      readonly drawnIds?: readonly string[];
      /** Optional capture for removed participants referenced by this outcome; omit when empty. */
      readonly captured?: readonly CapturedProfile[];
    };

/** One current division per group. Team IDs stay stable across moves, pins and refreshes. */
export interface DivisionTeam {
  readonly teamId: string;
  readonly participantIds: readonly string[];
  /** Saved team display name from Składy; defaults to "Drużyna N" when absent. */
  readonly name?: string;
  /** Saved paint index; absent uses the team's position. */
  readonly color?: number;
}

export type DivisionMode = "count" | "size";

export type DivisionRecord =
  | {
      readonly status: "empty";
      /** Saved UI settings when they differ from defaults; older records omit them. */
      readonly mode?: DivisionMode;
      readonly count?: number;
      readonly size?: number;
    }
  | {
      readonly status: "realized";
      /** Count stores the number of teams; size stores the maximum members per team. */
      readonly mode: DivisionMode;
      readonly value: number;
      /** Both Składy settings; older records omit the inactive setting. */
      readonly count?: number;
      readonly size?: number;
      readonly teams: readonly DivisionTeam[];
      /** Participants kept in their current team during shuffles and refreshes. */
      readonly pins: readonly string[];
      /** Captured display data for removed participants still assigned to a team. */
      readonly captured?: readonly CapturedProfile[];
    };

/** Frozen lineup. Source IDs identify the participants even after group deletion. */
export interface TeamSnapshot {
  readonly sourceGroupId: string;
  readonly division: Extract<DivisionRecord, { status: "realized" }>;
  readonly people: readonly (ProfileRecord & { readonly participantId: string })[];
}

export interface ArrangementRecord extends TeamSnapshot {
  readonly name: string;
}

/** Saved Gramy lesson. The header ID must match the record target's gameId. */
export interface GameRecord {
  readonly header: ActivityHeader;
  readonly data: Tournament;
  readonly roster?: Roster;
  readonly archived?: boolean;
}

/** Saved Ocenomat locker set. The machine ID must match the record target's cabinetId. */
export interface CabinetRecord {
  readonly machine: CabinetSet;
  readonly session?: LockerSession;
}

export type PlayState = "open" | "started" | "completed";

export interface PlayRecord {
  readonly state: PlayState;
}

export interface ScheduleRecord {
  readonly matchIds: readonly string[];
}

export interface OccupancyRecord {
  readonly slotIndices: readonly number[];
}

export interface ScoreRecord {
  readonly home: number;
  readonly away: number;
}

export type TimerMode = "single" | "interval";
export type TimerPhase = "work" | "rest";
export type TimerStatus = "stopped" | "running" | "paused" | "finished";

/** Durations are milliseconds. Single mode retains the interval settings without playing them. */
export interface TimerSettings {
  readonly mode: TimerMode;
  readonly workMs: number;
  readonly restMs: number;
  readonly count: number;
  readonly sound: boolean;
}

/** One workspace Cyk timer slot. Running stores a UTC deadline; paused stores a remaining duration. */
export type TimerRecord =
  | { readonly status: "stopped"; readonly settings: TimerSettings }
  | {
      readonly status: "running";
      readonly settings: TimerSettings;
      readonly phase: TimerPhase;
      readonly round: number;
      readonly deadlineMs: number;
    }
  | {
      readonly status: "paused";
      readonly settings: TimerSettings;
      readonly phase: TimerPhase;
      readonly round: number;
      readonly remainingMs: number;
    }
  | { readonly status: "finished"; readonly settings: TimerSettings };

/** Mandatory single-row group records. Profiles have a separate compound key. */
export const GROUP_RECORD_KINDS = [
  "scope",
  "lifecycle",
  "name",
  "membership",
  "order",
  "session",
  "draw",
  "division",
] as const;
export type GroupRecordKind = (typeof GROUP_RECORD_KINDS)[number];

export type RecordRef =
  | { [K in GroupRecordKind]: { readonly kind: K; readonly groupId: string } }[GroupRecordKind]
  | { readonly kind: "profile"; readonly groupId: string; readonly participantId: string }
  | { readonly kind: "quick"; readonly tool: ToolOwner }
  | { readonly kind: "arrangement"; readonly arrangementId: string }
  | { readonly kind: "game"; readonly gameId: string }
  | { readonly kind: "cabinet"; readonly cabinetId: string }
  | { readonly kind: "play"; readonly tournamentId: string }
  | { readonly kind: "schedule"; readonly tournamentId: string }
  | { readonly kind: "occupancy"; readonly tournamentId: string }
  | { readonly kind: "score"; readonly tournamentId: string; readonly matchId: string }
  | { readonly kind: "timer" };

export type RecordKind = RecordRef["kind"];

/** Closed runtime and type source for removable record kinds. */
export const REMOVABLE_RECORD_KINDS = [
  ...GROUP_RECORD_KINDS,
  "profile",
  "arrangement",
  "game",
  "cabinet",
] as const satisfies readonly RecordKind[];

export type RemovableRecordKind = (typeof REMOVABLE_RECORD_KINDS)[number];

export type RefOf<K extends RecordKind> = Extract<RecordRef, { readonly kind: K }>;

export type ScopedRefOf<K extends RecordKind> = K extends "timer"
  ? { readonly kind: "timer" }
  : K extends "quick" | "arrangement" | "game" | "cabinet"
    ? { readonly kind: K }
    : K extends "play" | "schedule" | "occupancy" | "score"
      ? { readonly kind: K; readonly tournamentId: string }
      : { readonly kind: K; readonly groupId: string };

export type ScopedRef = {
  readonly [K in RecordKind]: ScopedRefOf<K>;
}[RecordKind];

interface RecordValues {
  readonly scope: ScopeRecord;
  readonly lifecycle: LifecycleRecord;
  readonly name: NameRecord;
  readonly membership: MembershipRecord;
  readonly order: OrderRecord;
  readonly session: SessionRecord;
  readonly profile: ProfileRecord;
  readonly quick: QuickRecord;
  readonly draw: DrawRecord;
  readonly division: DivisionRecord;
  readonly arrangement: ArrangementRecord;
  readonly game: GameRecord;
  readonly cabinet: CabinetRecord;
  readonly play: PlayRecord;
  readonly schedule: ScheduleRecord;
  readonly occupancy: OccupancyRecord;
  readonly score: ScoreRecord;
  readonly timer: TimerRecord;
}

export type StoredRecordFor<K extends RecordKind> = {
  readonly [Kind in K]: {
    readonly kind: Kind;
    readonly target: RefOf<Kind>;
    readonly value: RecordValues[Kind];
    readonly version: string;
  };
}[K];

export type StoredRecord = StoredRecordFor<RecordKind>;

export type ExpectedVersion = string | "absent";

export type CurrentVersion = string | "deleted" | "absent";

export interface RecordGuard {
  readonly target: RecordRef;
  readonly expected: ExpectedVersion;
}

export type RecordPut = {
  readonly [K in RecordKind]: {
    readonly op: "put";
    readonly target: RefOf<K>;
    readonly expected: ExpectedVersion;
    readonly value: StoredRecordFor<K>["value"];
  };
}[RecordKind];

/** Only removable record kinds may use remove; durable slots and retained records use typed puts. */
export type RecordRemove = {
  readonly [K in RemovableRecordKind]: {
    readonly op: "remove";
    readonly target: RefOf<K>;
    readonly expected: string;
  };
}[RemovableRecordKind];

export type RecordChange = RecordPut | RecordRemove;

export type RecoveryChange =
  | {
      readonly op: "put";
      readonly key: string;
      readonly owner: string;
      readonly expected: ExpectedVersion;
      readonly value: JsonValue;
    }
  | {
      readonly op: "remove";
      readonly key: string;
      readonly expected: string;
    };

declare const fenceBrand: unique symbol;

/** Opaque store generation fence captured by actions before an edit begins. */
export interface StoreFence {
  readonly generation: string;
  readonly [fenceBrand]: true;
}

export type ObservedRecordFor<K extends RecordKind> = {
  readonly [Kind in K]:
    | {
        readonly kind: Kind;
        readonly status: "present";
        readonly target: RefOf<Kind>;
        readonly value: RecordValues[Kind];
        readonly version: string;
      }
    | {
        readonly kind: Kind;
        readonly status: "deleted";
        readonly target: RefOf<Kind>;
        readonly version: string;
      }
    | {
        readonly kind: Kind;
        readonly status: "absent";
        readonly target: RefOf<Kind>;
      };
}[K];

export type ObservedRecord = ObservedRecordFor<RecordKind>;

/** Atomic observation of record values and versions plus the guards derived from them. */
export interface ActionObservation {
  readonly fence: StoreFence;
  readonly guards: readonly RecordGuard[];
  readonly records: readonly ObservedRecord[];
}

export interface PendingEncodePlan {
  readonly guards: readonly RecordGuard[];
  readonly changes: readonly RecordChange[];
}

/** Explicit timestamp-free commit intent verified inside one serialized readwrite transaction. */
export interface TransactionRequest extends PendingEncodePlan {
  readonly fence: StoreFence;
  readonly recoveries?: readonly RecoveryChange[];
  readonly signal?: AbortSignal;
}

export interface StoredRecovery {
  readonly key: string;
  readonly owner: string;
  readonly value: JsonValue;
  readonly version: string;
}

export interface StoredPending {
  readonly batchId: string;
  readonly bytes: Uint8Array;
  readonly revision: number;
}

export type StoreProfile =
  { readonly kind: "unpaired" } | { readonly kind: "enrolled"; readonly workspaceId: string };

/** Existing game row captured before a transaction replaces it. */
export interface PendingGameBase {
  readonly gameId: string;
  readonly value: GameRecord;
}

export interface PendingEncodeInput {
  readonly batchId: string;
  readonly generation: string;
  readonly plan: PendingEncodePlan;
  /** Present only when the transaction updates a game row that already existed. */
  readonly gameBases?: PendingGameBase[];
}

/** Synchronous encoder provided by enrolled bootstrap. It must not use the network. */
export type PendingEncoder = (input: PendingEncodeInput) => Uint8Array;

interface BaseOpenOptions {
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
  readonly generation?: string;
  /** Injectable UUID factory for deterministic tests of generations and batches. */
  readonly newId?: () => string;
}

export interface UnpairedOpenOptions extends BaseOpenOptions {
  readonly encodePending?: never;
}

export interface EnrolledOpenOptions extends BaseOpenOptions {
  readonly encodePending: PendingEncoder;
}

export interface CommittedChange {
  readonly op: "put" | "remove";
  readonly target: RecordRef;
  readonly token: string;
}

/** Local commit outcome. It carries no delivery or outbox metadata. */
export interface CommitResult {
  readonly revision: number;
  readonly changes: readonly CommittedChange[];
  readonly recoveryKeys: readonly string[];
}

export type Unsubscribe = () => void;

export interface SubscriptionOptions {
  readonly onError?: (error: unknown) => void;
}

export type RecordsListener<K extends RecordKind> = (
  records: readonly StoredRecordFor<K>[],
) => void;
export type RecoveriesListener = (records: readonly StoredRecovery[]) => void;

/** Metadata needed by the group selector; excludes profiles, work and preferences. */
export interface GroupDirectoryEntry {
  readonly groupId: string;
  readonly scope: GroupScope;
  readonly tool: ToolOwner | null;
  readonly name: string | null;
  readonly state: LifecycleState;
}

export type DirectoryListener = (entries: readonly GroupDirectoryEntry[]) => void;

export interface ObservedValue<T> {
  readonly value: T;
  readonly version: string;
}

/** Group rows and guards read together, including the quick pointer if applicable. */
export type GroupSnapshot = {
  readonly [K in GroupRecordKind]: ObservedValue<RecordValues[K]>;
} & {
  readonly fence: StoreFence;
  readonly groupId: string;
  readonly profiles: ReadonlyMap<string, ObservedValue<ProfileRecord>>;
  readonly quick: (ObservedValue<QuickRecord> & { readonly tool: ToolOwner }) | null;
  readonly guards: readonly RecordGuard[];
};

export interface QuickSlotSnapshot {
  readonly fence: StoreFence;
  readonly tool: ToolOwner;
  readonly quick: ObservedValue<QuickRecord>;
  readonly group: GroupSnapshot | null;
}

/** Metadata-only group directory reads and liveQuery subscriptions. */
export interface GroupDirectoryStore {
  /** Reads only group scope, name and lifecycle metadata; no profiles, work or timer rows. */
  listDirectory(): Promise<readonly GroupDirectoryEntry[]>;
  subscribeDirectory(listener: DirectoryListener, options?: SubscriptionOptions): Unsubscribe;
}

/** Feature-facing local store. It exposes no database keys, enrollment, pending bytes, retries or network. */
export interface ClassroomStore {
  readonly fence: StoreFence;

  observe(refs: readonly RecordRef[]): Promise<ActionObservation>;
  /** Rejects a missing or incomplete group. */
  readGroup(groupId: string): Promise<GroupSnapshot>;
  /** Follows the pointer and reads its group in the same transaction. */
  readQuickSlot(tool: ToolOwner): Promise<QuickSlotSnapshot>;
  subscribeGroup(
    groupId: string,
    listener: (group: GroupSnapshot | null) => void,
    options?: SubscriptionOptions,
  ): Unsubscribe;
  subscribeQuickSlot(
    tool: ToolOwner,
    listener: (slot: QuickSlotSnapshot) => void,
    options?: SubscriptionOptions,
  ): Unsubscribe;
  getRevision(): Promise<number>;

  read<K extends RecordKind>(ref: RefOf<K>): Promise<StoredRecordFor<K> | undefined>;
  list<K extends RecordKind>(scope: ScopedRefOf<K>): Promise<readonly StoredRecordFor<K>[]>;

  getRecovery(key: string): Promise<StoredRecovery | undefined>;
  listRecoveries(owner: string): Promise<readonly StoredRecovery[]>;

  /** Atomically verifies fence, mandatory guards and dependencies, then stores changes, revision, recovery and enrolled pending bytes. */
  transact(request: TransactionRequest): Promise<CommitResult>;

  /** Scoped liveQuery subscriptions deliver committed snapshots and terminate on stale generation. */
  subscribe<K extends RecordKind>(
    scope: ScopedRefOf<K>,
    listener: RecordsListener<K>,
    options?: SubscriptionOptions,
  ): Unsubscribe;
  subscribeRecoveries(
    owner: string,
    listener: RecoveriesListener,
    options?: SubscriptionOptions,
  ): Unsubscribe;
}

export interface BackupPreview {
  readonly cabinets: number;
  readonly classIds: readonly string[];
  readonly arrangements: number;
  readonly groups: number;
  readonly people: number;
  readonly timer: TimerStatus;
  /** Installs this exact preview only if the unpaired workspace is still unused. */
  restore(): Promise<void>;
  /** Replaces all unpaired classroom records only if the workspace revision still matches. */
  replace(expectedRevision: number): Promise<void>;
}

/** Bootstrap capability for profile lifecycle, backups and outbox inspection. */
export interface StoreAdmin {
  readonly store: ClassroomStore & GroupDirectoryStore;
  exportBackup(): Promise<string>;
  previewBackup(text: string): BackupPreview;
  close(): void;
  getPending(batchId: string): Promise<StoredPending | undefined>;
  listPending(): Promise<readonly StoredPending[]>;
}
