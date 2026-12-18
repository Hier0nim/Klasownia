import {
  allocatedRows,
  predecessor,
  advance,
  retainReceipt,
} from "../features/sync/replica/dependencies.ts";
import { pupilRow, type ClassAction } from "../features/sync/replica/class-actions.ts";
import type { CabinetAction } from "../features/sync/replica/cabinet-actions.ts";
import {
  prepareAttempt,
  withoutViewDefaults,
  type Enrollment,
  type Action,
  type Replica,
  type Attempt,
} from "../features/sync/replica/commands.ts";
import type { readSnapshot } from "../features/sync/replica/rows.ts";
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from "idb";
import { createBackup, resumeBackupClocks, type ParsedBackup } from "./backup.ts";
import {
  initialState as initialCabinets,
  MAX_MACHINES,
  validateState,
} from "../features/ocenomat/model.ts";
import type { CabinetSet, CabinetState } from "../features/ocenomat/types.ts";
import {
  assembleDocuments,
  isUntouchedDemo,
  sameJson,
  splitDocuments,
  type TeachingData,
  type TeachingDocument,
} from "./teaching-documents.ts";
import { initialWorkspace, seedDemoRosters } from "./storage.ts";
import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";
import type { SavedClass } from "./workspace-schema.ts";
import { updateTimer } from "../features/cyk/timing.ts";
import { expireMatchClocks } from "../features/gramy/session.ts";
import {
  checkServerBase,
  enrollmentSchema,
  type PendingBatch,
  type ServerBase,
} from "./pending-edits.ts";

import * as v from "valibot";

type SaveResult = "unsupported" | "saved" | "stale" | "damaged" | "unavailable";

interface KlasowniaDatabase extends DBSchema {
  sync: { key: "base"; value: ServerBase };
  pending: { key: number; value: PendingBatch };
  documents: { key: string; value: TeachingDocument };
  snapshots: {
    key: "teaching" | "revision" | "restore-revision" | "untouched-demo" | `recovery:${string}`;
    value: string | number;
  };
}

function recoveryOwner(scope: Enrollment) {
  return `recovery:owner:${scope.origin}:${scope.workspaceId}` as const;
}

interface Database {
  db: IDBPDatabase<KlasowniaDatabase>;
  scope?: Enrollment;
}
const localStores = ["snapshots", "documents"] as const;
const enrolledStores = [...localStores, "sync", "pending"] as const;
type Mode = "readonly" | "readwrite";
type Transaction<Access extends Mode = Mode> = IDBPTransaction<
  KlasowniaDatabase,
  typeof localStores | typeof enrolledStores,
  Access
>;

export const databaseName = "klasownia-app";
const enrolledPrefix = "klasownia-enrolled:";

/** Add document storage, leaving any pre-release records untouched. */
async function openDatabase(name: string, scope?: Enrollment): Promise<Database> {
  if (!scope && name.startsWith(enrolledPrefix)) throw new Error("Reserved database name");
  let rejectBlocked: (error: Error) => void = () => {};
  const blocked = new Promise<never>((_, reject) => {
    rejectBlocked = reject;
  });
  const opening = openDB<KlasowniaDatabase>(name, scope ? 1 : 3, {
    upgrade(db, oldVersion) {
      if (scope) {
        db.createObjectStore("sync");
        db.createObjectStore("pending", { keyPath: "localRevision" });
      }
      if (oldVersion < 2) db.createObjectStore("snapshots");
      db.createObjectStore("documents", { keyPath: "key" });
    },
    blocking() {
      void opening.then((db) => db.close());
    },
    blocked() {
      rejectBlocked(new Error("Database upgrade blocked"));
      void opening.then(
        (db) => db.close(),
        () => {},
      );
    },
  });
  return { db: await Promise.race([opening, blocked]), scope };
}

/** Check the binding in the same transaction as every read or edit. */
function transaction<Access extends Mode, T>(
  { db, scope }: Database,
  mode: Access,
  work: (tx: Transaction<Access>, base: ServerBase | undefined) => Promise<T>,
) {
  const tx = db.transaction(scope ? enrolledStores : localStores, mode);
  return commit(tx, async () => {
    if (!scope) return work(tx, undefined);
    const base = await tx.objectStore("sync").get("base");
    return work(tx, checkServerBase(scope, base));
  });
}

/** Wait for the transaction to commit. Work must await only IndexedDB requests. */
async function commit<T>(tx: Transaction, run: () => Promise<T>) {
  try {
    const [value] = await Promise.all([run(), tx.done]);
    return value;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* The transaction may already have ended. */
    }
    throw error;
  }
}

/** Validate both teaching modules before exposing a saved snapshot to the app. */
function decode(data: unknown): TeachingData {
  if (!record(data) || data.version !== 1) throw new Error("Invalid teaching snapshot");
  return { workspace: decodeWorkspace(data.workspace), ocenomat: validateState(data.ocenomat) };
}

/** Read the revision without copying the whole workspace. */
async function readRevision(tx: Transaction, key: "revision" | "restore-revision" = "revision") {
  const revision = await tx.objectStore("snapshots").get(key);
  return typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0
    ? revision
    : 0;
}

/** Write only changed documents. The global revision orders transactions across tabs. */
async function saveDocuments(
  tx: Transaction<"readwrite">,
  before: TeachingData | null,
  after: TeachingData,
  revision: number,
) {
  const store = tx.objectStore("documents");
  const rows: TeachingDocument[] = Array.from(splitDocuments(after), ([key, contents]) => ({
    key,
    version: 1,
    revision,
    contents,
  }));
  if (!sameJson(after, assembleDocuments(rows, revision))) throw new Error("Incomplete save");
  const previous = before ? splitDocuments(before) : new Map<string, string>();
  // A restore replaces even missing or unreferenced rows not present in the tab's cache.
  if (!before) await store.clear();
  let changed = false;
  for (const row of rows) {
    const { key, contents } = row;
    if (previous.get(key) !== contents) {
      await store.put(row);
      changed = true;
    }
    previous.delete(key);
  }
  for (const key of previous.keys()) {
    await store.delete(key);
    changed = true;
  }
  return changed;
}

/** Retry conversion on startup if an earlier transaction aborted after the schema upgrade. */
async function loadTeachingData(tx: Transaction<"readwrite">) {
  const meta = tx.objectStore("snapshots");
  const documents = tx.objectStore("documents");
  const revision = await readRevision(tx);
  const legacy = await meta.get("teaching");
  const rows = await documents.getAll();
  if (rows.length || (legacy === undefined && (await meta.count()))) {
    try {
      if (legacy !== undefined) throw new Error("Conflicting teaching saves");
      return { revision, data: assembleDocuments(rows, revision) };
    } catch {
      return { revision, damaged: JSON.stringify({ revision, legacy, documents: rows }) };
    }
  }
  let data: TeachingData;
  let firstRun = false;
  if (legacy === undefined) {
    data = { workspace: initialWorkspace(true), ocenomat: initialCabinets() };
    // An upgrade can leave pre-release records even when both teaching stores are empty.
    if (tx.db.objectStoreNames.length === tx.objectStoreNames.length) {
      seedDemoRosters(data.workspace);
      firstRun = isUntouchedDemo(data, "fresh");
    }
  } else {
    try {
      if (typeof legacy !== "string") throw new Error("Invalid teaching snapshot");
      const snapshot = parseSavedJson(legacy);
      data = decode(snapshot);
      firstRun =
        revision === 1 &&
        // The original save had only the snapshot and its revision.
        (await meta.count()) === 2 &&
        sameJson(snapshot, { version: 1, ...data }) &&
        isUntouchedDemo(data, "legacy");
    } catch {
      return { revision, damaged: typeof legacy === "string" ? legacy : JSON.stringify(legacy) };
    }
  }
  const initialRevision = revision || 1;
  await saveDocuments(tx, null, data, initialRevision);
  const checked = assembleDocuments(await documents.getAll(), initialRevision);
  if (!sameJson(data, checked)) throw new Error("Incomplete conversion");
  // A restore or any later edit retires the marker, even if the sample IDs survive.
  if (firstRun) await meta.put(1, "untouched-demo");
  else await meta.delete("untouched-demo");
  await meta.put(initialRevision, "revision");
  if (legacy !== undefined) await meta.delete("teaching");
  return { revision: initialRevision, data: checked };
}

/** Replace or remove exactly the item that was opened for editing. */
function replaceItem<T extends { id: string }>(items: T[], id: string, before?: T, after?: T) {
  const current = items.find((item) => item.id === id);
  if (!sameJson(current, before)) return null;
  if (!after) return items.filter((item) => item.id !== id);
  return current ? items.map((item) => (item.id === id ? after : item)) : [...items, after];
}

/** Keep draft turns only for sets in the backup, or remove turns for a deleted set. */
function withoutTurns(workspace: TeachingData["workspace"], remove: (id: string) => boolean) {
  if (!workspace.lockerSessions) return workspace;
  return {
    ...workspace,
    lockerSessions: Object.fromEntries(
      Object.entries(workspace.lockerSessions).filter(([id]) => !remove(id)),
    ),
  };
}

/** Only a completely empty database can receive its first server snapshot. */
function installBaseline({ db }: Database, replica: Replica, data: TeachingData) {
  const { scope, rows } = replica;
  const base = checkServerBase(scope, {
    workspaceId: scope.workspaceId,
    generation: scope.generation,
    cursor: rows.cursor,
    replica,
  });
  const tx = db.transaction(enrolledStores, "readwrite");
  return commit(tx, async () => {
    for (const name of enrolledStores) {
      if (await tx.objectStore(name).count()) throw new Error("Workspace already exists");
    }
    await tx.objectStore("sync").add(base, "base");
    await saveDocuments(tx, null, data, 1);
    await tx.objectStore("snapshots").add(1, "revision");
    return { revision: 1, data };
  });
}

/** Open the local-only save, including automatic conversion of the released snapshot. */
export function openPersistence(options: { name?: string; onChange?: () => void } = {}) {
  return startPersistence(options.name ?? databaseName, options.onChange);
}

/** Recover only a completed generation change in the same login's database. */
export async function committedScope(scope: Enrollment) {
  const { db } = await openDatabase(enrolledPrefix + scope.enrollmentId, scope);
  try {
    const base = await db.get("sync", "base");
    if (!base || base.replica?.blocked === "revoked") return;
    const saved = base.replica?.scope;
    if (
      !saved ||
      saved.generation < scope.generation ||
      !sameJson({ ...scope, generation: saved.generation }, saved) ||
      base?.generation !== saved.generation ||
      base.replica?.rows.generation !== saved.generation
    )
      throw new Error("Different enrollment");
    return saved;
  } finally {
    db.close();
  }
}

/** Open only the database allocated to this login. The local-only save stays separate. */
export function openReplica(
  scope: Enrollment,
  onChange?: () => void,
  pull?: ReturnType<typeof readSnapshot>,
  isCurrent?: (scope: Enrollment) => boolean,
) {
  const owner = v.parse(enrollmentSchema, scope);
  return startPersistence(enrolledPrefix + owner.enrollmentId, onChange, owner, pull, isCurrent);
}

/** Both storage modes share the same edit queue and tab conflict checks. */
async function startPersistence(
  name: string,
  onChange?: () => void,
  scope?: Enrollment,
  pull?: ReturnType<typeof readSnapshot>,
  isCurrent?: (scope: Enrollment) => boolean,
) {
  let committed: TeachingData = {
    workspace: initialWorkspace(false),
    ocenomat: { activeId: null, machines: [] },
  };
  let database: Database | undefined;
  let revision = 0;
  let damaged: string | null = null;
  let displayed: Replica | undefined = scope && pull && { scope, rows: pull.rows };
  try {
    database = await openDatabase(name, scope);
    const save =
      displayed && pull
        ? await installBaseline(database, displayed, pull.data)
        : await transaction(database, "readwrite", async (tx, base) => {
            displayed = base?.replica;
            if (!scope) return loadTeachingData(tx);
            const revision = await readRevision(tx);
            const rows = await tx.objectStore("documents").getAll();
            return { revision, data: assembleDocuments(rows, revision) };
          });
    revision = save.revision;
    if (save.data) committed = save.data;
    else damaged = save.damaged;
  } catch (error) {
    database?.db.close();
    if (scope) throw error;
    database = undefined;
  }

  // The controllers can edit a draft without publishing it as part of another tool's save.
  const state = structuredClone(committed.workspace);
  const cabinet = { state: structuredClone(committed.ocenomat), saveSet };
  let pending = Promise.resolve<SaveResult>("saved");
  let queuedWrites = 0;
  let restored = false;
  let workspaceUnsaved = false;

  /** Queue writes. Item edits may use newer data; whole-workspace writes may not. */
  function write(
    prepare: (base: TeachingData) => TeachingData | null,
    {
      restore = false,
      itemEdit = false,
      action,
      saved,
    }: {
      restore?: boolean;
      itemEdit?: boolean;
      action?: Action;
      saved?: () => void;
    } = {},
  ): Promise<SaveResult> {
    const seen = displayed;
    queuedWrites++;
    pending = pending
      .then(async (): Promise<SaveResult> => {
        if (!database) return "unavailable";
        if (restored) return "stale";
        if (damaged !== null && !restore) return "damaged";
        let changed: boolean;
        try {
          const result = await transaction(database, "readwrite", async (tx, server) => {
            // Revocation can invalidate the browser even if clearing IndexedDB failed.
            if (scope && isCurrent && !isCurrent(scope)) return null;
            const latest = await readRevision(tx);
            const newer = latest !== revision;
            if (newer && (!itemEdit || (await readRevision(tx, "restore-revision")) > revision))
              return null;
            if (newer && server?.replica) {
              if (action?.kind !== "renamePupil" || !seen) return null;
              const row = pupilRow(seen.rows, action);
              if (!row || !sameJson(row, pupilRow(server.replica.rows, action))) return null;
            }
            const store = tx.objectStore("snapshots");
            const documents = tx.objectStore("documents");
            const base = newer ? assembleDocuments(await documents.getAll(), latest) : committed;
            const next = prepare(base);
            if (!next) return null;
            if (server?.replica && next.workspace !== base.workspace && !itemEdit) {
              withoutViewDefaults(base, next);
              // Match expiry changes only the displayed clock, not the server fixture.
              if (
                base.workspace.activities?.gramy?.active.id ===
                next.workspace.activities?.gramy?.active.id
              ) {
                const expired = structuredClone(base.workspace.game);
                if (expireMatchClocks(expired, Date.now())) {
                  for (const [index, match] of next.workspace.game.matches.entries()) {
                    const saved = base.workspace.game.matches[index];
                    if (saved && !match.done && sameJson(match.clock, expired.matches[index].clock))
                      match.clock = structuredClone(saved.clock);
                  }
                }
              }
            }

            let intent: PendingBatch | undefined;
            if (server) {
              if (!seen || server.replica.blocked || server.replica.restore)
                throw new Error("Enrollment blocked");
              const queue = await tx.objectStore("pending").getAll();
              const mutationId = crypto.randomUUID();
              const rows = newer ? seen.rows : server.replica.rows;
              const replica = { ...seen, rows: allocatedRows(rows, queue) };
              const attempt = prepareAttempt(replica, mutationId, base, next, action, queue);
              // Never append behind an older unsendable batch or save half of an edit.
              if (!attempt || server.replica.unsupported) {
                if (!sameJson(base, next)) return "unsupported" as const;
                return { changed: false, next, newer };
              }
              intent = {
                mutationId,
                action,
                attempt,
                predecessor: predecessor(queue, attempt),
                workspaceId: server.workspaceId,
                generation: server.generation,
                enrollmentId: server.replica.scope.enrollmentId,
                baseCursor: server.cursor,
                localRevision: latest + 1,
              };
            }
            const changed = await saveDocuments(tx, restore ? null : base, next, latest + 1);
            if (restore) await store.delete("teaching");
            if (changed) {
              if (restore || latest === 1) await store.delete("untouched-demo");
              await store.put(latest + 1, "revision");
              if (restore) await store.put(latest + 1, "restore-revision");
              if (intent) await tx.objectStore("pending").add(intent);
              if (scope && isCurrent && !isCurrent(scope)) throw new Error("Enrollment changed");
            }
            return { changed, next, newer };
          });
          if (!result) return "stale";
          if (result === "unsupported") return result;
          changed = result.changed;
          // Other controllers still display the old workspace until they adopt it.
          if (changed && !result.newer) {
            revision++;
            committed = result.next;
          }
          restored = restore;
          saved?.();
        } catch {
          return "unavailable";
        }
        if (changed) onChange?.();
        return "saved";
      })
      .finally(() => queuedWrites--);
    return pending;
  }

  /** Confirm a notification or detect a newer save when a tab regains focus. */
  async function hasNewerSave() {
    await pending;
    if (!database || restored) return false;
    try {
      return (await transaction(database, "readonly", (tx) => readRevision(tx))) > revision;
    } catch {
      return false;
    }
  }

  /** Read and adopt one revision. With explicit discard, also allow reinstalling the same revision. */
  async function adoptNewerSave(
    canAdopt: (ocenomat: CabinetState) => boolean,
    publish: (ocenomat: CabinetState) => void,
    discardWorkspace = false,
  ) {
    const writes = pending;
    await writes;
    if (
      !database ||
      restored ||
      damaged !== null ||
      (workspaceUnsaved && !discardWorkspace) ||
      writes !== pending
    )
      return false;
    const startingRevision = revision;
    let next: TeachingData;
    let nextRevision: number;
    let nextReplica: Replica | undefined;
    try {
      const saved = await transaction(database, "readonly", async (tx, base) => {
        nextReplica = base?.replica;
        const latest = await readRevision(tx);
        if (latest <= startingRevision && !discardWorkspace) return null;
        return {
          revision: latest,
          data: assembleDocuments(await tx.objectStore("documents").getAll(), latest),
        };
      });
      if (!saved) return false;
      nextRevision = saved.revision;
      next = saved.data;
    } catch {
      return false;
    }
    if (
      writes !== pending ||
      startingRevision !== revision ||
      (workspaceUnsaved && !discardWorkspace) ||
      !canAdopt(next.ocenomat)
    )
      return false;

    committed = next;
    displayed = nextReplica;
    revision = nextRevision;
    installWorkspace(next.workspace);
    workspaceUnsaved = false;
    cabinet.state = structuredClone(next.ocenomat);
    publish(cabinet.state);
    return true;
  }

  function installWorkspace(saved: TeachingData["workspace"]) {
    const workspace = structuredClone(saved);
    // The timer commands hold this object for the lifetime of the tab.
    delete state.timer.sound;
    delete state.timer.finished;
    Object.assign(state.timer, workspace.timer);
    workspace.timer = state.timer;
    delete state.activities;
    delete state.lockerSessions;
    delete state.teamDestination;
    Object.assign(state, workspace);
  }

  let latestWorkspaceWrite: Promise<SaveResult> | undefined;
  async function saveWorkspace(action?: Action) {
    const workspace = structuredClone(state);
    const saving = write((base) => ({ ...base, workspace }), { action });
    latestWorkspaceWrite = saving;
    const status = await saving;
    if (status === "unsupported") {
      // A newer direct action owns its own optimistic view. Item forms never changed it.
      if (!workspaceUnsaved && saving === latestWorkspaceWrite)
        installWorkspace(committed.workspace);
    } else workspaceUnsaved = status !== "saved";
    return status;
  }

  /** Save a form's proposal without changing the open workspace on failure. */
  function saveProposal(proposal: TeachingData["workspace"], action?: Action) {
    const workspace = structuredClone(proposal);
    return write((base) => ({ ...base, workspace }), {
      action,
      saved() {
        installWorkspace(workspace);
        workspaceUnsaved = false;
      },
    });
  }

  /** Settle deadlines against the saved clocks, without saving a tab's other edits. */
  function settleClocks(time: number) {
    return write(
      (base) => {
        const workspace = structuredClone(base.workspace);
        const timerChanged = updateTimer(workspace.timer, time);
        const gameChanged = !scope && expireMatchClocks(workspace.game, time);
        return timerChanged || gameChanged ? { ...base, workspace } : base;
      },
      { itemEdit: true, action: { kind: "timer", command: "advance" } },
    );
  }

  /** Save one class without committing a stale copy of other classroom data. */
  function saveClass(id: string, before?: SavedClass, after?: SavedClass, action?: ClassAction) {
    const expected = structuredClone(before);
    const replacement = structuredClone(after);
    return write(
      (base) => {
        if (scope && action?.kind === "renamePupil") {
          const parent = base.workspace.classes.find((entry) => entry.id === id);
          const child = parent?.students.find((student) => student.id === action.student.id);
          if (!parent || !sameJson(child, action.student)) return null;
          const updated = {
            ...parent,
            students: parent.students.map((student) =>
              student === child ? { ...student, name: action.name } : student,
            ),
          };
          return {
            ...base,
            workspace: {
              ...base.workspace,
              classes: base.workspace.classes.map((entry) => (entry === parent ? updated : entry)),
            },
          };
        }
        const classes = replaceItem(base.workspace.classes, id, expected, replacement);
        return classes && { ...base, workspace: { ...base.workspace, classes } };
      },
      {
        itemEdit: true,
        action,
        saved() {
          const classes = replaceItem(state.classes, id, expected, structuredClone(replacement));
          if (classes) state.classes = classes;
        },
      },
    );
  }

  /** Save one set, including turn cleanup when it is deleted. */
  async function saveSet(
    id: string,
    before?: CabinetSet,
    after?: CabinetSet,
    action?: CabinetAction,
  ) {
    const expected = structuredClone(before);
    const replacement = structuredClone(after);
    /** Apply the same edit to the durable and tab-local libraries independently. */
    function edit(library: CabinetState, set?: CabinetSet) {
      const machines = replaceItem(library.machines, id, expected, set);
      if (!machines) return null;
      const activeId =
        machines.find((item) => item.id === library.activeId)?.id ?? machines[0]?.id ?? null;
      return { activeId, machines };
    }

    let conflict: "conflict" | "limit" | undefined;
    const result = await write(
      (base) => {
        const ocenomat = edit(base.ocenomat, replacement);
        if (!ocenomat || ocenomat.machines.length > MAX_MACHINES) {
          conflict = ocenomat ? "limit" : "conflict";
          return null;
        }
        return {
          workspace: replacement
            ? base.workspace
            : withoutTurns(base.workspace, (setId) => setId === id),
          ocenomat,
        };
      },
      {
        itemEdit: true,
        action,
        saved() {
          const local = edit(cabinet.state, structuredClone(replacement));
          if (local) cabinet.state = local;
          if (!replacement) delete state.lockerSessions?.[id];
        },
      },
    );
    return conflict ?? result;
  }

  /** Export the latest save, or retain an unsaved classroom draft in its own backup. */
  async function exportBackup() {
    await pending;
    if (damaged !== null) throw new Error("Download the unreadable save before restoring a backup");
    if (!database) return createBackup(state, committed.ocenomat);
    const current = await transaction(database, "readonly", async (tx) =>
      assembleDocuments(await tx.objectStore("documents").getAll(), await readRevision(tx)),
    );
    if (!workspaceUnsaved) return createBackup(current.workspace, current.ocenomat);
    const sets = new Set(current.ocenomat.machines.map((set) => set.id));
    return createBackup(
      withoutTurns(state, (id) => !sets.has(id)),
      current.ocenomat,
    );
  }

  /** A sender never holds an IndexedDB transaction across a network request. */
  function syncTransaction<T>(
    work: (
      tx: Transaction<"readwrite">,
      base: ServerBase,
      replica: Replica,
      first?: PendingBatch,
    ) => Promise<T>,
  ) {
    if (!database || !scope) throw new Error("Not enrolled");
    return transaction(database, "readwrite", async (tx, base) => {
      if (!base) throw new Error("Missing baseline");
      const first = (await tx.objectStore("pending").openCursor())?.value;
      if (
        first &&
        (first.enrollmentId !== scope.enrollmentId ||
          first.workspaceId !== scope.workspaceId ||
          first.generation !== scope.generation)
      )
        throw new Error("Invalid outbox scope");
      return work(tx, base, base.replica, first);
    });
  }
  /** Keep rejected proposals and their original commands out of subsequent delivery. */
  async function quarantine(
    tx: Transaction<"readwrite">,
    replica: Replica,
    first?: PendingBatch,
    relatedOnly = false,
  ) {
    // A blocked generation can leave the teacher's visible work newer than any document.
    if (!relatedOnly && workspaceUnsaved) {
      const id = crypto.randomUUID();
      const backup = createBackup(state, cabinet.state);
      await tx
        .objectStore("snapshots")
        .add(JSON.stringify({ backup, commands: [] }), `recovery:${id}`);
      (replica.rejected ??= []).push({ id, when: backup.savedAt });
    }
    if (!first) return;
    const revision = await readRevision(tx);
    const data = assembleDocuments(await tx.objectStore("documents").getAll(), revision);
    const backup = createBackup(data.workspace, data.ocenomat);
    const pending = tx.objectStore("pending");
    const commands = await pending.getAll();
    const related = new Set([first.localRevision]);
    for (const item of commands) {
      if (!relatedOnly || (item.predecessor && related.has(item.predecessor)))
        related.add(item.localRevision);
    }
    const id = first.mutationId;
    await tx.objectStore("snapshots").add(
      JSON.stringify({
        backup,
        commands: commands.filter((item) => related.has(item.localRevision)),
      }),
      `recovery:${id}`,
    );
    (replica.rejected ??= []).push({ id, action: first.action, when: backup.savedAt });
    for (const revision of related) await pending.delete(revision);
  }
  const sync = {
    /** Remove access and leave the recovery index beside the copies in one commit. */
    async revoke() {
      await syncTransaction(async (tx, _, replica, first) => {
        await quarantine(tx, replica, first);
        if (replica.rejected?.length) {
          await tx
            .objectStore("snapshots")
            .put(JSON.stringify(replica.rejected), recoveryOwner(replica.scope));
        }
        for (const store of enrolledStores)
          if (store !== "snapshots") await tx.objectStore(store).clear();
      });
    },
    /** A failed copy leaves the original owner index intact for the next sign-in. */
    async recover() {
      if (!scope || !indexedDB.databases) return;
      const owner = recoveryOwner(scope);
      for (const { name } of await indexedDB.databases()) {
        if (!name?.startsWith(enrolledPrefix) || name === enrolledPrefix + scope.enrollmentId)
          continue;
        const source = await openDatabase(name, scope);
        try {
          const old = (await source.db.get("sync", "base"))?.replica;
          if (old?.blocked === "revoked" && recoveryOwner(old.scope) === owner) {
            // A quota failure may have interrupted quarantine before it could write the index.
            const previous = await openReplica(old.scope);
            await previous.sync.revoke();
          }
          const saved = await source.db.get("snapshots", owner);
          if (typeof saved !== "string") continue;
          const items: NonNullable<Replica["rejected"]> = JSON.parse(saved);
          const copies = await Promise.all(
            items.map((item) => source.db.get("snapshots", `recovery:${item.id}`)),
          );
          await syncTransaction(async (tx, base, replica) => {
            for (const [index, item] of items.entries()) {
              const contents = copies[index];
              if (typeof contents !== "string") throw new Error("Missing recovery copy");
              if (replica.rejected?.some((previous) => previous.id === item.id)) continue;
              (replica.rejected ??= []).push(item);
              await tx.objectStore("snapshots").put(contents, `recovery:${item.id}`);
            }
            await tx.objectStore("sync").put(base, "base");
          });
          await source.db.clear("snapshots");
        } finally {
          source.db.close();
        }
      }
    },
    recovery: (id: string) =>
      syncTransaction(async (tx) => {
        const saved = await tx.objectStore("snapshots").get(`recovery:${id}`);
        if (typeof saved !== "string") throw new Error("Missing recovery copy");
        return JSON.stringify(JSON.parse(saved).backup);
      }),
    dismiss: (id: string) =>
      syncTransaction(async (tx, base, replica) => {
        await tx.objectStore("snapshots").delete(`recovery:${id}`);
        replica.rejected = replica.rejected?.filter((item) => item.id !== id);
        await tx.objectStore("sync").put(base, "base");
      }),
    prepareRestore: (cursor: number, request: { body: string; mutationId: string }) =>
      syncTransaction(async (tx, base, replica, first) => {
        if (
          replica.restore ||
          first ||
          replica.blocked ||
          cursor !== base.cursor ||
          (await readRevision(tx)) !== revision
        )
          return false;
        replica.restore = request;
        await tx.objectStore("sync").put(base, "base");
        return true;
      }),
    cancelRestore: () =>
      syncTransaction(async (tx, base, replica) => {
        delete replica.restore;
        await tx.objectStore("sync").put(base, "base");
      }),
    /** A full refresh is explicit after a restore or loss of history. Never carry the old outbox forward. */
    refresh: (
      scope: Enrollment,
      pull: ReturnType<typeof readSnapshot>,
      expectedRevision?: number,
    ) =>
      syncTransaction(async (tx, base, replica, first) => {
        if (
          queuedWrites > 0 ||
          (expectedRevision !== undefined && expectedRevision !== (await readRevision(tx))) ||
          scope.deviceId !== replica.scope.deviceId ||
          scope.workspaceId !== replica.scope.workspaceId ||
          scope.enrollmentId !== replica.scope.enrollmentId ||
          pull.rows.generation !== scope.generation ||
          pull.rows.workspaceId !== scope.workspaceId ||
          pull.rows.cursor < base.cursor
        )
          throw new Error("Wrong workspace");
        await quarantine(tx, replica, first);
        const revision = (await readRevision(tx)) + 1;
        await saveDocuments(tx, null, pull.data, revision);
        await tx.objectStore("snapshots").put(revision, "revision");
        await tx.objectStore("snapshots").put(revision, "restore-revision");
        await tx.objectStore("sync").put(
          {
            ...base,
            generation: scope.generation,
            cursor: pull.rows.cursor,
            replica: { scope, rows: pull.rows, rejected: replica.rejected },
          },
          "base",
        );
      }),
    read: () =>
      syncTransaction(async (tx, base, replica, first) => ({
        replica,
        first,
        cursor: base.cursor,
        revision: await readRevision(tx),
      })),
    /** Erase only the enrolled database. Concurrent sends cannot recreate its binding. */
    clear: (confirmedRevision?: number, confirmedCopies?: string[]) =>
      syncTransaction(async (tx, _, replica) => {
        if (
          confirmedCopies &&
          !sameJson(confirmedCopies, replica.rejected?.map((item) => item.id) ?? [])
        )
          return false;
        if (confirmedRevision !== undefined && (await readRevision(tx)) !== confirmedRevision)
          return false;
        for (const store of enrolledStores) await tx.objectStore(store).clear();
        return true;
      }),
    block: (reason: string) =>
      syncTransaction(async (tx, base, replica) => {
        replica.blocked = reason;
        if (reason === "generationChanged" || reason === "historyExpired") delete replica.restore;
        await tx.objectStore("sync").put(base, "base");
      }),
    reject: (id: string, reason: NonNullable<PendingBatch["rejected"]>) =>
      syncTransaction(async (tx, _, replica, first) => {
        if (replica.blocked || first?.mutationId !== id) return false;
        await tx.objectStore("pending").put({ ...first, rejected: reason });
        return true;
      }),
    replace: (id: string, replacement: { mutationId: string; attempt: Attempt }) =>
      syncTransaction(async (tx, _, replica, first) => {
        if (replica.blocked || first?.mutationId !== id) return false;
        await tx.objectStore("pending").put({ ...first, ...replacement, rejected: undefined });
        return true;
      }),
    /** A receipt can clear only its own head. Adopt a complete pull once no local overlay remains. */
    install: (
      cursor: number,
      id: string | undefined,
      pull: ReturnType<typeof readSnapshot>,
      reject = false,
      receipt?: number,
    ) =>
      syncTransaction(async (tx, base, replica, first) => {
        if (
          replica.blocked ||
          replica.restore ||
          first?.mutationId !== id ||
          cursor !== base.cursor
        )
          return false;
        if (
          pull.rows.generation !== base.generation ||
          pull.rows.workspaceId !== base.workspaceId ||
          pull.rows.cursor < cursor
        )
          throw new Error("Stale pull");
        const pending = tx.objectStore("pending");
        const automatic = first?.action?.kind === "timer" && first.action.command === "advance";
        // An automatic boundary contains no teacher input. Never archive it as a rejected edit.
        if (reject && !automatic) await quarantine(tx, replica, first, true);
        else if (first) {
          if (
            reject &&
            automatic &&
            replica.rows.timers[0].revision === pull.rows.timers[0].revision
          ) {
            replica.advanceRetry = {
              revision: pull.rows.timers[0].revision,
              after: performance.timeOrigin + performance.now() + 15000,
            };
          }
          await pending.delete(first.localRevision);
          for (const child of await pending.getAll()) {
            if (child.predecessor !== first.localRevision) continue;
            if (receipt && receipt > cursor && advance(child, pull.rows, receipt))
              await pending.put(child);
            else await quarantine(tx, replica, child, true);
          }
        }
        if (await pending.count()) {
          if (first && !reject && receipt && receipt > cursor)
            retainReceipt(replica.rows, pull.rows, receipt);
          await tx.objectStore("sync").put(base, "base");
          return true;
        }
        if (!reject && cursor === pull.rows.cursor) return true;
        const latest = await readRevision(tx);
        await saveDocuments(tx, null, pull.data, latest + 1);
        await tx.objectStore("snapshots").put(latest + 1, "revision");
        base.cursor = pull.rows.cursor;
        replica.rows = pull.rows;
        await tx.objectStore("sync").put(base, "base");
        return true;
      }),
  };

  return {
    sync,
    async localCopy() {
      await pending;
      if (!database || scope || damaged || workspaceUnsaved)
        throw new Error("Local save unavailable");
      return transaction(database, "readonly", async (tx) => {
        const revision = await readRevision(tx);
        const data = assembleDocuments(await tx.objectStore("documents").getAll(), revision);
        const demo = await tx.objectStore("snapshots").get("untouched-demo");
        return {
          revision,
          data:
            demo === 1 && (isUntouchedDemo(data, "fresh") || isUntouchedDemo(data, "legacy"))
              ? undefined
              : data,
        };
      });
    },
    damaged,
    readable: database !== undefined,
    hasNewerSave,
    adoptNewerSave,
    hasPendingWrite: () => queuedWrites > 0,
    hasUnsavedWorkspace: () => workspaceUnsaved,
    workspace: {
      state,
      save: saveWorkspace,
      saveClass,
      saveProposal,
      settleClocks,
      hasGameLibrary: () =>
        displayed?.rows.selections.find((row) => row.key === "gramy")?.value?.hasLibrary,
      canAdvanceTimer(time: number) {
        const retry = displayed?.advanceRetry;
        return (
          !retry || retry.revision !== displayed?.rows.timers[0].revision || time >= retry.after
        );
      },
    },
    cabinet,
    exportBackup,
    /** Replace all teaching data with a validated backup. */
    async restore(backup: ParsedBackup) {
      if (scope) return "unavailable" as const;
      const workspace = resumeBackupClocks(backup.workspace, backup.savedAt);
      if (!workspace) return "invalid" as const;
      const ocenomat = structuredClone(backup.ocenomat);
      return write(() => ({ workspace, ocenomat }), { restore: true });
    },
  };
}
