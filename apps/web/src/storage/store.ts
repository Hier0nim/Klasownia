import { liveQuery, type Table } from "dexie";
import { groupTables, queryGroup, queryQuickSlot } from "./group-reads.ts";
import { reviewBackup, type PortableRow } from "../classroom/backup.ts";
import {
  GenerationMismatchError,
  GuardConflictError,
  PendingBatchConflictError,
  RecoveryConflictError,
  StoreClosedError,
  StoreFenceError,
  TransactionAbortedError,
  ValidationError,
  type GuardIssue,
  type RecoveryConflict,
} from "./errors.ts";
import {
  initializeWorkspace,
  StorageDatabase,
  type MetaRow,
  type RevisionRow,
  type GenerationRow,
} from "./schema.ts";
import {
  validateClassroomDomain,
  type GroupProfileLabels,
} from "../classroom/rules/transaction.ts";
import {
  draftGroup,
  parseLifecycleValue,
  parseNameValue,
  parseProfileValue,
  parseScopeValue,
  parseToolOwner,
  putValueFor,
  refKey,
  validateRecordRef,
  validateScopedRef,
  validateUuidField,
} from "../classroom/records.ts";
import {
  findRows,
  getRow,
  makeRow,
  primaryKeyOf,
  recordKinds,
  requireStoredVersion,
  storedFromRow,
  targetTable,
} from "./targets.ts";
import {
  type ActionObservation,
  type BackupPreview,
  type ClassroomStore,
  type CommitResult,
  type CommittedChange,
  type DirectoryListener,
  type EnrolledOpenOptions,
  type GroupDirectoryEntry,
  type GroupDirectoryStore,
  type GroupSnapshot,
  type QuickSlotSnapshot,
  type ToolOwner,
  type ObservedRecord,
  type PendingEncoder,
  type PendingGameBase,
  type RecordChange,
  type RecordGuard,
  type RecordKind,
  type RecordRef,
  type RecordsListener,
  type RecoveriesListener,
  type RecoveryChange,
  type RefOf,
  type ScopedRef,
  type ScopedRefOf,
  type StoreAdmin,
  type StoreFence,
  type StoreProfile,
  type StoredPending,
  type StoredRecordFor,
  type StoredRecovery,
  type SubscriptionOptions,
  type TransactionRequest,
  type UnpairedOpenOptions,
  type Unsubscribe,
} from "./types.ts";
import {
  prepareTransaction,
  validateGeneration,
  validateProfile,
  validateRefs,
} from "./validation.ts";

function databaseNameFor(profile: StoreProfile): string {
  if (profile.kind === "unpaired") {
    return "klasownia-classroom-unpaired";
  }
  return `klasownia-classroom-enrolled-${encodeURIComponent(profile.workspaceId)}`;
}

function requireGeneration(row: MetaRow | undefined, generation: string): GenerationRow {
  if (!row || row.id !== "generation" || row.generation !== generation) {
    throw new GenerationMismatchError();
  }
  return row;
}

function requireRevision(row: MetaRow | undefined): RevisionRow {
  if (!row || row.id !== "workspace" || !Number.isSafeInteger(row.revision) || row.revision < 0) {
    throw new GenerationMismatchError("Workspace metadata has an invalid revision.");
  }
  return row;
}

function planTables(
  db: StorageDatabase,
  plan: TransactionRequest,
  queuesPending: boolean,
): Table[] {
  const tables = new Set<Table>([db.meta, db.batches]);
  for (const { target } of [...plan.guards, ...plan.changes]) {
    tables.add(targetTable(db, target.kind));
  }
  if (plan.guards.length > 0 || plan.changes.length > 0) {
    tables.add(db.tombstones);
  }
  if ((plan.recoveries?.length ?? 0) > 0) {
    tables.add(db.recoveries);
  }
  if (queuesPending) {
    tables.add(db.pending);
  }
  return [...tables];
}

function mapRecoveryRow(row: StoredRecovery): StoredRecovery {
  return {
    key: row.key,
    owner: row.owner,
    value: row.value,
    version: requireStoredVersion(row.version, "Stored recovery"),
  };
}

function fingerprint(value: unknown): string {
  return JSON.stringify(value) ?? "undefined";
}

/** Internal bridge used by remote replica storage without exposing the database on the admin facade. */
export interface StoreBackend {
  readonly db: StorageDatabase;
  readonly generation: string;
  readonly workspaceId: string | undefined;
  assertOpen(): void;
}

export interface StoreImplementationOptions {
  readonly encoder?: PendingEncoder;
  readonly newId?: () => string;
  readonly workspaceId?: string;
}

class StoreImplementation {
  readonly fence: StoreFence;
  private readonly db: StorageDatabase;
  private readonly generation: string;
  private readonly workspaceId: string | undefined;
  private readonly encoder: PendingEncoder | undefined;
  private readonly newId: (() => string) | undefined;
  private readonly cleanups = new Set<Unsubscribe>();
  private readonly activeTransactions = new Set<{ abort(): void }>();
  private closed = false;

  constructor(db: StorageDatabase, generation: string, options: StoreImplementationOptions) {
    this.db = db;
    this.generation = generation;
    this.workspaceId = options.workspaceId;
    this.encoder = options.encoder;
    this.newId = options.newId;
    this.fence = Object.freeze({ generation }) as unknown as StoreFence;
  }

  backend(): StoreBackend {
    return {
      db: this.db,
      generation: this.generation,
      workspaceId: this.workspaceId,
      assertOpen: () => this.assertOpen(),
    };
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const cleanup of [...this.cleanups]) {
      cleanup();
    }
    for (const active of [...this.activeTransactions]) {
      try {
        active.abort();
      } catch {
        // The transaction may already have completed between close and abort.
      }
    }
    this.db.close();
  }

  private async observeRecord(target: RecordRef): Promise<ObservedRecord> {
    const row = await getRow(this.db, target);
    if (row) return { ...storedFromRow(target.kind, row), status: "present" };
    const tombstone = await this.db.tombstones.get(refKey(target));
    return (
      tombstone
        ? { kind: target.kind, status: "deleted", target, version: tombstone.version }
        : { kind: target.kind, status: "absent", target }
    ) as ObservedRecord;
  }

  async observe(refs: readonly RecordRef[]): Promise<ActionObservation> {
    this.assertOpen();
    const checkedRefs = validateRefs(refs);
    const tables = new Set<Table>([this.db.meta, this.db.tombstones]);
    for (const ref of checkedRefs) tables.add(targetTable(this.db, ref.kind));
    return this.readChecked([...tables], async () => {
      const records = await Promise.all(checkedRefs.map((target) => this.observeRecord(target)));
      const guards: RecordGuard[] = records.map((record) => ({
        target: record.target,
        expected: record.status === "present" ? record.version : "absent",
      }));
      return { fence: this.fence, guards, records };
    });
  }

  async readGroup(id: string): Promise<GroupSnapshot> {
    const groupId = validateUuidField(id, "groupId");
    const group = await this.readChecked([this.db.meta, ...groupTables(this.db)], () =>
      queryGroup(this.db, this.fence, groupId),
    );
    if (!group) throw new ValidationError(`Group ${groupId} is missing.`);
    return group;
  }

  async readQuickSlot(owner: ToolOwner): Promise<QuickSlotSnapshot> {
    const tool = parseToolOwner(owner, "tool");
    return this.readChecked([this.db.meta, ...groupTables(this.db)], () =>
      queryQuickSlot(this.db, this.fence, tool),
    );
  }

  subscribeGroup(
    id: string,
    listener: (group: GroupSnapshot | null) => void,
    options?: SubscriptionOptions,
  ) {
    this.assertOpen();
    const groupId = validateUuidField(id, "groupId");
    return this.subscribeScoped(
      groupTables(this.db),
      () => queryGroup(this.db, this.fence, groupId),
      listener,
      options,
      (group) => group?.guards,
    );
  }

  subscribeQuickSlot(
    owner: ToolOwner,
    listener: (slot: QuickSlotSnapshot) => void,
    options?: SubscriptionOptions,
  ) {
    this.assertOpen();
    const tool = parseToolOwner(owner, "tool");
    return this.subscribeScoped(
      groupTables(this.db),
      () => queryQuickSlot(this.db, this.fence, tool),
      listener,
      options,
      (slot) => slot.group?.guards ?? slot.quick.version,
    );
  }

  async getRevision(): Promise<number> {
    this.assertOpen();
    return this.readChecked(
      [this.db.meta],
      async () => requireRevision(await this.db.meta.get("workspace")).revision,
    );
  }

  async exportBackup(): Promise<string> {
    this.assertOpen();
    const records = await this.readChecked(this.db.tables, async () => {
      const result: PortableRow[] = [];
      for (const kind of recordKinds) {
        for (const row of await targetTable(this.db, kind).toArray()) {
          const { target, value } = storedFromRow(kind, row);
          result.push({ target, value });
        }
      }
      return result;
    });
    const file = { format: "klasownia", version: 2, records };
    const checked = reviewBackup(file);
    return JSON.stringify({ ...file, records: checked.records });
  }

  previewBackup(text: string): BackupPreview {
    this.assertOpen();
    if (this.encoder) throw new ValidationError("Paired restore requires online replacement.");
    const { records, removed, ...summary } = reviewBackup(JSON.parse(text));
    return {
      ...summary,
      restore: async () => {
        this.assertOpen();
        await this.write(this.db.tables, async () => {
          // Revision zero is exclusive to a freshly initialized local workspace.
          const head = await this.readWritableRevisionRow();
          if (head.revision !== 0) throw new ValidationError("Destination is already in use.");
          const version = this.nextBatchId();
          await this.db.batches.add({ batchId: version });
          for (const { target, value } of records) {
            const table = targetTable(this.db, target.kind);
            const row = makeRow(target, value, version);
            if (target.kind === "timer" || target.kind === "quick") await table.put(row);
            else await table.add(row);
          }
          for (const target of removed) {
            await this.db.tombstones.add({ key: refKey(target), version, revision: 1 });
          }
          this.assertOpen();
          await this.db.meta.put({ id: "workspace", revision: 1 });
        });
      },
      replace: async (expectedRevision: number) => {
        this.assertOpen();
        if (this.encoder) throw new ValidationError("Paired restore requires online replacement.");
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
          throw new ValidationError("expectedRevision must be a non-negative safe integer.");
        }
        await this.write(this.db.tables, async () => {
          const head = await this.readWritableRevisionRow();
          if (head.revision !== expectedRevision) {
            throw new ValidationError(
              `Workspace revision does not match (expected ${expectedRevision}, current ${head.revision}).`,
            );
          }
          const version = this.nextBatchId();
          await this.checkBatchUnused(version, false);
          const nextRevision = head.revision + 1;
          const incoming = new Set(records.map(({ target }) => refKey(target)));
          const deletedKeys = new Set<string>();
          for (const kind of recordKinds) {
            const table = targetTable(this.db, kind);
            for (const row of await table.toArray()) {
              const { target } = storedFromRow(kind, row);
              const key = refKey(target);
              if (incoming.has(key)) continue;
              await table.delete(primaryKeyOf(target));
              deletedKeys.add(key);
            }
          }
          const staleTombstones = new Set(
            (await this.db.tombstones.toArray()).map((row) => row.key),
          );
          await this.db.batches.add({ batchId: version });
          for (const { target, value } of records) {
            const key = refKey(target);
            await targetTable(this.db, target.kind).put(makeRow(target, value, version));
            if (staleTombstones.delete(key)) await this.db.tombstones.delete(key);
          }
          for (const target of removed) {
            const key = refKey(target);
            if (!incoming.has(key)) deletedKeys.add(key);
          }
          for (const key of new Set([...deletedKeys, ...staleTombstones])) {
            await this.db.tombstones.put({ key, version, revision: nextRevision });
          }
          this.assertOpen();
          await this.db.meta.put({ id: "workspace", revision: nextRevision });
        });
      },
    };
  }

  async read<K extends RecordKind>(refInput: RefOf<K>): Promise<StoredRecordFor<K> | undefined> {
    this.assertOpen();
    const ref = validateRecordRef(refInput, "target");
    return this.readChecked([this.db.meta, targetTable(this.db, ref.kind)], async () => {
      const row = await getRow(this.db, ref);
      return row ? (storedFromRow(ref.kind, row) as unknown as StoredRecordFor<K>) : undefined;
    });
  }

  async list<K extends RecordKind>(
    scopeInput: ScopedRefOf<K>,
  ): Promise<readonly StoredRecordFor<K>[]> {
    this.assertOpen();
    const scope = validateScopedRef(scopeInput, "scope") as unknown as ScopedRefOf<K>;
    return this.readChecked([this.db.meta, targetTable(this.db, scope.kind)], () =>
      this.queryRecords(scope),
    );
  }

  async listDirectory(): Promise<readonly GroupDirectoryEntry[]> {
    this.assertOpen();
    return this.readChecked([this.db.meta, this.db.scopes, this.db.names, this.db.lifecycles], () =>
      this.queryDirectory(),
    );
  }

  private async queryDirectory(): Promise<readonly GroupDirectoryEntry[]> {
    const [scopeRows, nameRows, lifecycleRows] = await Promise.all([
      this.db.scopes.toArray(),
      this.db.names.toArray(),
      this.db.lifecycles.toArray(),
    ]);
    const names = new Map(nameRows.map((row) => [row.groupId, row]));
    const lifecycles = new Map(lifecycleRows.map((row) => [row.groupId, row]));
    const entries: GroupDirectoryEntry[] = [];
    for (const scopeRow of [...scopeRows].sort((left, right) =>
      left.groupId.localeCompare(right.groupId),
    )) {
      const nameRow = names.get(scopeRow.groupId);
      const lifecycleRow = lifecycles.get(scopeRow.groupId);
      if (!nameRow || !lifecycleRow) {
        throw new GenerationMismatchError(
          `Group directory metadata for ${scopeRow.groupId} is incomplete.`,
        );
      }
      requireStoredVersion(scopeRow.version, "Directory scope");
      requireStoredVersion(nameRow.version, "Directory name");
      requireStoredVersion(lifecycleRow.version, "Directory lifecycle");
      const scope = parseScopeValue(scopeRow.value, `Directory scope for ${scopeRow.groupId}`);
      const name = parseNameValue(nameRow.value, `Directory name for ${scopeRow.groupId}`);
      const lifecycle = parseLifecycleValue(
        lifecycleRow.value,
        `Directory lifecycle for ${scopeRow.groupId}`,
      );
      entries.push({
        groupId: scopeRow.groupId,
        scope: scope.scope,
        tool: scope.tool as GroupDirectoryEntry["tool"],
        name: name.name,
        state: lifecycle.state,
      });
    }
    return entries;
  }

  async getRecovery(keyInput: string): Promise<StoredRecovery | undefined> {
    this.assertOpen();
    const key = validateUuidField(keyInput, "key");
    return this.readChecked([this.db.meta, this.db.recoveries], async () => {
      const row = await this.db.recoveries.get(key);
      return row ? mapRecoveryRow(row) : undefined;
    });
  }

  async listRecoveries(ownerInput: string): Promise<readonly StoredRecovery[]> {
    this.assertOpen();
    const owner = validateUuidField(ownerInput, "owner");
    return this.readChecked([this.db.meta, this.db.recoveries], () => this.queryRecoveries(owner));
  }

  async getPending(batchIdInput: string): Promise<StoredPending | undefined> {
    this.assertOpen();
    const batchId = validateUuidField(batchIdInput, "batchId");
    return this.readChecked([this.db.meta, this.db.pending], async () => {
      const row = await this.db.pending.get(batchId);
      return row ? this.mapPendingRow(row) : undefined;
    });
  }

  async listPending(): Promise<readonly StoredPending[]> {
    this.assertOpen();
    return this.readChecked([this.db.meta, this.db.pending], async () => {
      const rows = await this.db.pending.orderBy("revision").toArray();
      return rows.map((row) => this.mapPendingRow(row));
    });
  }

  private nextBatchId(): string {
    const batchId = validateUuidField(this.newId ? this.newId() : crypto.randomUUID(), "batchId");
    if (batchId === this.generation) {
      throw new ValidationError("The workspace generation UUID cannot be used as a batch ID.");
    }
    return batchId;
  }

  async transact(request: TransactionRequest): Promise<CommitResult> {
    this.assertOpen();
    const plan = prepareTransaction(request);
    this.assertFence(plan.fence);
    const batchId = this.nextBatchId();
    const pendingEncoder =
      this.encoder !== undefined && plan.changes.length > 0 ? this.encoder : undefined;

    const { signal, recoveries = [] } = plan;
    return this.write(
      planTables(this.db, plan, !!pendingEncoder),
      async () => {
        const revisionRow = await this.readWritableRevisionRow();
        const observed = await this.checkGuardsAndChanges(plan);
        await this.checkRecoveries(recoveries);
        await this.checkBatchUnused(batchId, pendingEncoder !== undefined);
        validateClassroomDomain(plan.changes, observed, await this.loadAddedProfileLabels(plan));
        await this.checkGameDrafts(plan);

        this.assertLive(signal);
        const nextRevision = revisionRow.revision + 1;
        const pendingBytes =
          pendingEncoder && this.encodePendingBytes(pendingEncoder, batchId, plan, observed);

        this.assertLive(signal);
        await this.db.batches.put({ batchId });
        this.assertLive(signal);

        const committedChanges = await this.applyChanges(
          plan.changes,
          batchId,
          nextRevision,
          signal,
        );
        await this.applyRecoveries(recoveries, batchId, signal);
        if (pendingBytes) {
          this.assertLive(signal);
          await this.db.pending.put({ batchId, bytes: pendingBytes, revision: nextRevision });
          this.assertLive(signal);
        }

        await this.db.meta.put({ id: "workspace", revision: nextRevision });

        return {
          revision: nextRevision,
          changes: committedChanges,
          recoveryKeys: recoveries.map((recovery) => recovery.key),
        };
      },
      signal,
    );
  }

  /** Keep cancellation attached until IndexedDB finishes committing, including restore. */
  private async write<T>(
    tables: Table[],
    action: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    this.assertLive(signal);
    let active: { abort(): void } | undefined;
    const abort = () => active?.abort();
    try {
      return await this.db.transaction("rw", tables, async (tx) => {
        this.assertLive(signal);
        active = tx;
        this.activeTransactions.add(tx);
        signal?.addEventListener("abort", abort, { once: true });
        const result = await action();
        this.assertLive(signal);
        return result;
      });
    } catch (error) {
      this.assertLive(signal);
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (active) this.activeTransactions.delete(active);
    }
  }

  private async readWritableRevisionRow(): Promise<RevisionRow> {
    requireGeneration(await this.db.meta.get("generation"), this.generation);
    const revisionRow = requireRevision(await this.db.meta.get("workspace"));
    this.assertOpen();
    if (revisionRow.revision >= Number.MAX_SAFE_INTEGER) {
      throw new ValidationError("Workspace revision cannot advance past Number.MAX_SAFE_INTEGER.");
    }
    return revisionRow;
  }

  private async checkGuardsAndChanges(plan: TransactionRequest): Promise<Map<string, unknown>> {
    const observed = new Map<string, unknown>();
    const issues: GuardIssue[] = [];
    const checks = [...plan.guards, ...plan.changes];
    const records = await Promise.all(checks.map((check) => this.observeRecord(check.target)));
    for (const [index, record] of records.entries()) {
      const { target, expected } = checks[index]!;
      const current = record.status === "present" ? record.version : record.status;
      observed.set(refKey(target), record.status === "present" ? record.value : undefined);
      if (expected !== current) issues.push({ target, expected, current });
    }
    if (issues.length > 0) {
      throw new GuardConflictError(issues);
    }
    return observed;
  }

  private async checkGameDrafts(plan: TransactionRequest) {
    const changed = new Set<string>();
    const groups = new Set<string>();
    for (const change of plan.changes) {
      if (change.target.kind !== "game") continue;
      changed.add(change.target.gameId);
      if (change.op !== "put") continue;
      const group = draftGroup(putValueFor<"game">(change));
      if (!group) continue;
      if (groups.has(group)) throw new ValidationError("Duplicate group draft.");
      groups.add(group);
    }
    for (const group of groups) {
      const drafts = await this.db.games
        .where("[value.data.stage+value.roster.classId]")
        .equals(["setup", group])
        .toArray();
      const other = drafts.find((row) => !row.value.archived && !changed.has(row.gameId));
      if (other)
        throw new GuardConflictError([
          {
            target: { kind: "game", gameId: other.gameId },
            expected: "absent",
            current: other.version,
          },
        ]);
    }
  }

  private async loadAddedProfileLabels(plan: TransactionRequest): Promise<GroupProfileLabels> {
    const groupIds = new Set<string>();
    for (const change of plan.changes) {
      if (change.op === "put" && change.target.kind === "profile" && change.expected === "absent") {
        groupIds.add(change.target.groupId);
      }
    }
    const labels = new Map<
      string,
      readonly { readonly participantId: string; readonly label: number }[]
    >();
    for (const groupId of groupIds) {
      const rows = await this.db.profiles.where("groupId").equals(groupId).toArray();
      labels.set(
        groupId,
        rows.map((row) => {
          const participantId = validateUuidField(
            row.participantId,
            `Stored profile participant in ${groupId}`,
          );
          requireStoredVersion(row.version, `Stored profile ${participantId} in ${groupId}`);
          const value = parseProfileValue(
            row.value,
            `Stored profile ${participantId} in ${groupId}`,
          );
          return { participantId, label: value.label };
        }),
      );
    }
    return labels;
  }

  private async checkRecoveries(recoveries: readonly RecoveryChange[]): Promise<void> {
    for (const recovery of recoveries) {
      const row = await this.db.recoveries.get(recovery.key);
      const current = row ? requireStoredVersion(row.version, "Stored recovery") : "absent";
      if (recovery.expected !== current) {
        const issue: RecoveryConflict = {
          key: recovery.key,
          expected: recovery.expected,
          current,
        };
        throw new RecoveryConflictError(issue);
      }
    }
  }

  private async checkBatchUnused(batchId: string, queuesPending: boolean): Promise<void> {
    if (await this.db.batches.get(batchId)) {
      throw new PendingBatchConflictError(batchId);
    }
    if (queuesPending && (await this.db.pending.get(batchId))) {
      throw new PendingBatchConflictError(batchId);
    }
  }

  private existingGameBases(
    plan: TransactionRequest,
    observed: ReadonlyMap<string, unknown>,
  ): PendingGameBase[] {
    const bases: PendingGameBase[] = [];
    for (const change of plan.changes) {
      if (change.op !== "put" || change.target.kind !== "game" || change.expected === "absent") {
        continue;
      }
      const current = observed.get(refKey(change.target));
      if (current === undefined) continue;
      bases.push({
        gameId: change.target.gameId,
        value: structuredClone(current as PendingGameBase["value"]),
      });
    }
    return bases;
  }

  private encodePendingBytes(
    encoder: PendingEncoder,
    batchId: string,
    plan: TransactionRequest,
    observed: ReadonlyMap<string, unknown>,
  ): Uint8Array {
    const gameBases = this.existingGameBases(plan, observed);
    const input = {
      batchId,
      generation: this.generation,
      plan: structuredClone({ guards: plan.guards, changes: plan.changes }),
      ...(gameBases.length > 0 ? { gameBases } : {}),
    };
    const bytes = encoder(input);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new ValidationError("encodePending must return a non-empty Uint8Array.");
    }
    return new Uint8Array(bytes);
  }

  private async applyChanges(
    changes: readonly RecordChange[],
    batchId: string,
    revision: number,
    signal: AbortSignal | undefined,
  ): Promise<CommittedChange[]> {
    const committedChanges: CommittedChange[] = [];
    for (const change of changes) {
      this.assertLive(signal);
      if (change.op === "put") {
        await targetTable(this.db, change.target.kind).put(
          makeRow(change.target, change.value, batchId),
        );
      } else {
        await targetTable(this.db, change.target.kind).delete(primaryKeyOf(change.target));
        await this.db.tombstones.put({
          key: refKey(change.target),
          version: batchId,
          revision,
        });
      }
      committedChanges.push({ op: change.op, target: change.target, token: batchId });
      this.assertLive(signal);
    }
    return committedChanges;
  }

  private async applyRecoveries(
    recoveries: readonly RecoveryChange[],
    token: string,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    for (const recovery of recoveries) {
      this.assertLive(signal);
      if (recovery.op === "put") {
        await this.db.recoveries.put({
          key: recovery.key,
          owner: recovery.owner,
          value: recovery.value,
          version: token,
        });
      } else {
        await this.db.recoveries.delete(recovery.key);
      }
      this.assertLive(signal);
    }
  }

  subscribe<K extends RecordKind>(
    scopeInput: ScopedRefOf<K>,
    listener: RecordsListener<K>,
    options?: SubscriptionOptions,
  ): Unsubscribe {
    this.assertOpen();
    const scope = validateScopedRef(scopeInput, "scope") as unknown as ScopedRefOf<K>;
    return this.subscribeScoped<readonly StoredRecordFor<K>[]>(
      [targetTable(this.db, scope.kind)],
      () => this.queryRecords(scope),
      listener,
      options,
    );
  }

  subscribeDirectory(listener: DirectoryListener, options?: SubscriptionOptions): Unsubscribe {
    this.assertOpen();
    return this.subscribeScoped<readonly GroupDirectoryEntry[]>(
      [this.db.scopes, this.db.names, this.db.lifecycles],
      () => this.queryDirectory(),
      listener,
      options,
    );
  }

  subscribeRecoveries(
    ownerInput: string,
    listener: RecoveriesListener,
    options?: SubscriptionOptions,
  ): Unsubscribe {
    this.assertOpen();
    const owner = validateUuidField(ownerInput, "owner");
    return this.subscribeScoped<readonly StoredRecovery[]>(
      [this.db.recoveries],
      () => this.queryRecoveries(owner),
      listener,
      options,
    );
  }

  private async queryRecords<K extends RecordKind>(
    scope: ScopedRefOf<K>,
  ): Promise<readonly StoredRecordFor<K>[]> {
    const rows = await findRows(this.db, scope as unknown as ScopedRef);
    return rows.map((row) => storedFromRow(scope.kind, row) as unknown as StoredRecordFor<K>);
  }

  private async queryRecoveries(owner: string): Promise<readonly StoredRecovery[]> {
    const rows = await this.db.recoveries.where("owner").equals(owner).sortBy("key");
    return rows.map(mapRecoveryRow);
  }

  private subscribeScoped<T>(
    tables: readonly Table[],
    query: () => Promise<T>,
    listener: (value: T) => void,
    options?: SubscriptionOptions,
    identity: (value: T) => unknown = (value) => value,
  ): Unsubscribe {
    let active = true;
    let hasValue = false;
    let lastFingerprint = "";
    let subscription: { unsubscribe(): void } | undefined;
    const cleanup: Unsubscribe = () => {
      if (!active) {
        return;
      }
      active = false;
      subscription?.unsubscribe();
      this.cleanups.delete(cleanup);
    };
    const terminate = (error?: unknown): void => {
      if (!active) {
        return;
      }
      cleanup();
      if (error !== undefined) {
        options?.onError?.(error);
      }
    };
    const observedQuery = () => this.readChecked([this.db.meta, ...tables], query);

    subscription = liveQuery(observedQuery).subscribe({
      next: (value) => {
        if (!active || this.closed) {
          return;
        }
        const nextFingerprint = fingerprint(identity(value));
        if (hasValue && nextFingerprint === lastFingerprint) {
          return;
        }
        hasValue = true;
        lastFingerprint = nextFingerprint;
        listener(value);
      },
      error: (error: unknown) => terminate(error),
    });
    this.cleanups.add(cleanup);
    return cleanup;
  }

  // Return Dexie's transaction promise directly. An async wrapper breaks liveQuery
  // delivery across tabs when browser timers are suspended.
  private readChecked<T>(tables: readonly Table[], reader: () => Promise<T>): Promise<T> {
    this.assertOpen();
    return this.db.transaction("r", tables, async () => {
      this.assertOpen();
      requireGeneration(await this.db.meta.get("generation"), this.generation);
      return await reader();
    });
  }

  private mapPendingRow(row: StoredPending): StoredPending {
    return {
      batchId: row.batchId,
      bytes: new Uint8Array(row.bytes),
      revision: row.revision,
    };
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new StoreClosedError();
    }
  }

  private assertLive(signal: AbortSignal | undefined): void {
    this.assertOpen();
    if (signal?.aborted) {
      throw new TransactionAbortedError();
    }
  }

  private assertFence(fence: StoreFence): void {
    if (fence !== this.fence) {
      throw new StoreFenceError();
    }
  }
}

const storeImplementations = new WeakMap<StoreAdmin, StoreImplementation>();

/** Internal sync storage access bound to one opened admin handle. */
export function getStoreBackend(admin: StoreAdmin): StoreBackend {
  const impl = storeImplementations.get(admin);
  if (!impl) throw new ValidationError("Unknown store handle.");
  return impl.backend();
}

function createFeatureStore(impl: StoreImplementation): ClassroomStore & GroupDirectoryStore {
  return Object.freeze({
    fence: impl.fence,
    observe: impl.observe.bind(impl),
    readGroup: impl.readGroup.bind(impl),
    readQuickSlot: impl.readQuickSlot.bind(impl),
    subscribeGroup: impl.subscribeGroup.bind(impl),
    subscribeQuickSlot: impl.subscribeQuickSlot.bind(impl),
    getRevision: impl.getRevision.bind(impl),
    read: impl.read.bind(impl),
    list: impl.list.bind(impl),
    listDirectory: impl.listDirectory.bind(impl),
    getRecovery: impl.getRecovery.bind(impl),
    listRecoveries: impl.listRecoveries.bind(impl),
    transact: impl.transact.bind(impl),
    subscribe: impl.subscribe.bind(impl),
    subscribeDirectory: impl.subscribeDirectory.bind(impl),
    subscribeRecoveries: impl.subscribeRecoveries.bind(impl),
  });
}

export function openClassroomStore(
  profile: { readonly kind: "unpaired" },
  options?: UnpairedOpenOptions,
): Promise<StoreAdmin>;
export function openClassroomStore(
  profile: { readonly kind: "enrolled"; readonly workspaceId: string },
  options: EnrolledOpenOptions,
): Promise<StoreAdmin>;
export async function openClassroomStore(
  profileInput: StoreProfile,
  options: UnpairedOpenOptions | EnrolledOpenOptions = {},
): Promise<StoreAdmin> {
  const profile = validateProfile(profileInput);
  const encodePending = "encodePending" in options ? options.encodePending : undefined;
  if (profile.kind === "enrolled") {
    if (typeof encodePending !== "function") {
      throw new ValidationError("Enrolled profiles require a synchronous pending encoder.");
    }
  } else if (encodePending !== undefined) {
    throw new ValidationError("Unpaired profiles must not provide a pending encoder.");
  }
  if (options.newId !== undefined && typeof options.newId !== "function") {
    throw new ValidationError("newId must be a function.");
  }
  const generationOption =
    options.generation === undefined ? undefined : validateGeneration(options.generation);
  const db = new StorageDatabase(databaseNameFor(profile), {
    ...(options.indexedDB ? { indexedDB: options.indexedDB } : {}),
    ...(options.IDBKeyRange ? { IDBKeyRange: options.IDBKeyRange } : {}),
  });
  try {
    db.on("populate", (tx) => {
      const rawGeneration =
        generationOption ?? (options.newId ? options.newId() : crypto.randomUUID());
      const generation = validateGeneration(rawGeneration);
      return initializeWorkspace(tx, generation);
    });
    await db.open();
    const generation = await db.transaction("r", db.meta, async () => {
      const generationRow = await db.meta.get("generation");
      const revisionRow = await db.meta.get("workspace");
      if (!generationRow || generationRow.id !== "generation") {
        throw new GenerationMismatchError("The workspace generation metadata is missing.");
      }
      if (!revisionRow || revisionRow.id !== "workspace") {
        throw new GenerationMismatchError("The workspace revision metadata is missing.");
      }
      validateGeneration(generationRow.generation);
      requireRevision(revisionRow);
      if (generationOption !== undefined && generationRow.generation !== generationOption) {
        throw new GenerationMismatchError();
      }
      return generationRow.generation;
    });
    const impl = new StoreImplementation(db, generation, {
      ...(typeof encodePending === "function" ? { encoder: encodePending } : {}),
      ...(options.newId ? { newId: options.newId } : {}),
      ...(profile.kind === "enrolled" ? { workspaceId: profile.workspaceId } : {}),
    });
    const store = createFeatureStore(impl);
    const admin: StoreAdmin = Object.freeze({
      store,
      exportBackup: () => impl.exportBackup(),
      previewBackup: (text: string) => impl.previewBackup(text),
      close: () => impl.close(),
      getPending: (batchId: string) => impl.getPending(batchId),
      listPending: () => impl.listPending(),
    });
    storeImplementations.set(admin, impl);
    return admin;
  } catch (error) {
    db.close();
    throw error;
  }
}
