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
  parseBinding,
  validateBaseline,
  type Binding,
  type DocumentEdit,
  type PendingBatch,
  type ServerBase,
} from "./pending-edits.ts";

type SaveResult = "saved" | "stale" | "damaged" | "unavailable";

interface KlasowniaDatabase extends DBSchema {
  serverDocuments: { key: string; value: TeachingDocument };
  sync: { key: "base"; value: ServerBase };
  pending: { key: number; value: PendingBatch };
  documents: { key: string; value: TeachingDocument };
  snapshots: {
    key: "teaching" | "revision" | "restore-revision" | "untouched-demo";
    value: string | number;
  };
}

interface Database {
  db: IDBPDatabase<KlasowniaDatabase>;
  binding?: Binding;
}
const localStores = ["snapshots", "documents"] as const;
const enrolledStores = [...localStores, "sync", "serverDocuments", "pending"] as const;
type Mode = "readonly" | "readwrite";
type Transaction<Access extends Mode = Mode> = IDBPTransaction<
  KlasowniaDatabase,
  typeof localStores | typeof enrolledStores,
  Access
>;

export const databaseName = "klasownia-app";
const enrolledPrefix = "klasownia-enrolled:";

/** Add document storage, leaving any pre-release records untouched. */
async function openDatabase(name: string, binding?: Binding): Promise<Database> {
  if (!binding && name.startsWith(enrolledPrefix)) throw new Error("Reserved database name");
  let rejectBlocked: (error: Error) => void = () => {};
  const blocked = new Promise<never>((_, reject) => {
    rejectBlocked = reject;
  });
  const opening = openDB<KlasowniaDatabase>(name, binding ? 1 : 3, {
    upgrade(db, oldVersion) {
      if (binding) {
        db.createObjectStore("sync");
        db.createObjectStore("serverDocuments", { keyPath: "key" });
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
  return { db: await Promise.race([opening, blocked]), binding };
}

/** Check the binding in the same transaction as every read or edit. */
function transaction<Access extends Mode, T>(
  { db, binding }: Database,
  mode: Access,
  work: (tx: Transaction<Access>, base: ServerBase | undefined) => Promise<T>,
) {
  const tx = db.transaction(binding ? enrolledStores : localStores, mode);
  return commit(tx, async () => {
    if (!binding) return work(tx, undefined);
    const base = await tx.objectStore("sync").get("base");
    const count = await tx.objectStore("serverDocuments").count();
    return work(tx, checkServerBase(binding, base, count));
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
  const edits: DocumentEdit[] = [];
  for (const row of rows) {
    const { key, contents } = row;
    if (previous.get(key) !== contents) {
      await store.put(row);
      edits.push({ key, contents, version: row.version });
    }
    previous.delete(key);
  }
  for (const key of previous.keys()) {
    await store.delete(key);
    edits.push({ key, deleted: true });
  }
  return edits;
}

/** Look up only edited keys in the last pull, never in the working documents or earlier batches. */
async function appendPending(
  tx: Transaction<"readwrite">,
  base: ServerBase,
  localRevision: number,
  edits: DocumentEdit[],
) {
  const server = tx.objectStore("serverDocuments");
  const changes: PendingBatch["changes"] = [];
  for (const edit of edits) {
    const row = await server.get(edit.key);
    if (
      row &&
      (!Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > base.cursor)
    )
      throw new Error("Invalid server revision");
    changes.push({ ...edit, baseRevision: row?.revision ?? 0 });
  }
  await tx.objectStore("pending").add({
    workspaceId: base.workspaceId,
    generation: base.generation,
    localRevision,
    mutationId: crypto.randomUUID(),
    baseCursor: base.cursor,
    changes,
  });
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
function installBaseline({ db }: Database, install: ReturnType<typeof validateBaseline>) {
  const tx = db.transaction(enrolledStores, "readwrite");
  return commit(tx, async () => {
    for (const name of enrolledStores) {
      if (await tx.objectStore(name).count()) throw new Error("Workspace already exists");
    }
    await tx.objectStore("sync").add(install.base, "base");
    const docs = tx.objectStore("documents");
    const server = tx.objectStore("serverDocuments");
    for (const row of install.documents) {
      await server.add(row);
      await docs.add({ ...row, revision: 1 });
    }
    await tx.objectStore("snapshots").add(1, "revision");
    return { revision: 1, data: install.data };
  });
}

/** Open the local-only save, including automatic conversion of the released snapshot. */
export function openPersistence(options: { name?: string; onChange?: () => void } = {}) {
  return startPersistence(options.name ?? databaseName, options.onChange);
}

/** Install a full baseline once, or omit it to reopen an existing workspace offline. */
export async function openEnrolledPersistence(
  expected: Binding,
  options: { baseline?: unknown; onChange?: () => void } = {},
) {
  const binding = parseBinding(expected);
  const install =
    options.baseline === undefined ? undefined : validateBaseline(binding, options.baseline);
  return startPersistence(enrolledPrefix + binding.workspaceId, options.onChange, binding, install);
}

/** Both storage modes share the same edit queue and tab conflict checks. */
async function startPersistence(
  name: string,
  onChange?: () => void,
  binding?: Binding,
  install?: ReturnType<typeof validateBaseline>,
) {
  let committed: TeachingData = {
    workspace: initialWorkspace(false),
    ocenomat: { activeId: null, machines: [] },
  };
  let database: Database | undefined;
  let revision = 0;
  let damaged: string | null = null;
  try {
    database = await openDatabase(name, binding);
    const save = install
      ? await installBaseline(database, install)
      : await transaction(database, "readwrite", async (tx) => {
          if (!binding) return loadTeachingData(tx);
          const revision = await readRevision(tx);
          const rows = await tx.objectStore("documents").getAll();
          return { revision, data: assembleDocuments(rows, revision) };
        });
    revision = save.revision;
    if (save.data) committed = save.data;
    else damaged = save.damaged;
  } catch (error) {
    database?.db.close();
    if (binding) throw error;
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
      saved,
    }: {
      restore?: boolean;
      itemEdit?: boolean;
      saved?: () => void;
    } = {},
  ): Promise<SaveResult> {
    queuedWrites++;
    pending = pending
      .then(async (): Promise<SaveResult> => {
        if (!database) return "unavailable";
        if (restored) return "stale";
        if (damaged !== null && !restore) return "damaged";
        let changed: boolean;
        try {
          const result = await transaction(database, "readwrite", async (tx, server) => {
            const latest = await readRevision(tx);
            const newer = latest !== revision;
            if (newer && (!itemEdit || (await readRevision(tx, "restore-revision")) > revision))
              return null;
            const store = tx.objectStore("snapshots");
            const documents = tx.objectStore("documents");
            const base = newer ? assembleDocuments(await documents.getAll(), latest) : committed;
            const next = prepare(base);
            if (!next) return null;
            const edits = await saveDocuments(tx, restore ? null : base, next, latest + 1);
            const changed = edits.length > 0;
            if (restore) await store.delete("teaching");
            if (changed) {
              if (restore || latest === 1) await store.delete("untouched-demo");
              await store.put(latest + 1, "revision");
              if (restore) await store.put(latest + 1, "restore-revision");
              if (server) await appendPending(tx, server, latest + 1, edits);
            }
            return { changed, next, newer };
          });
          if (!result) return "stale";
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
    try {
      const saved = await transaction(database, "readonly", async (tx) => {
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

  async function saveWorkspace() {
    const status = await write((base) => ({ ...base, workspace: structuredClone(state) }));
    workspaceUnsaved = status !== "saved";
    return status;
  }

  /** Save a form's proposal without changing the open workspace on failure. */
  function saveProposal(proposal: TeachingData["workspace"]) {
    const workspace = structuredClone(proposal);
    return write((base) => ({ ...base, workspace }), {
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
        const gameChanged = expireMatchClocks(workspace.game, time);
        return timerChanged || gameChanged ? { ...base, workspace } : base;
      },
      { itemEdit: true },
    );
  }

  /** Save one class without committing a stale copy of other classroom data. */
  function saveClass(id: string, before?: SavedClass, after?: SavedClass) {
    const expected = structuredClone(before);
    const replacement = structuredClone(after);
    return write(
      (base) => {
        const classes = replaceItem(base.workspace.classes, id, expected, replacement);
        return classes && { ...base, workspace: { ...base.workspace, classes } };
      },
      {
        itemEdit: true,
        saved() {
          const classes = replaceItem(state.classes, id, expected, structuredClone(replacement));
          if (classes) state.classes = classes;
        },
      },
    );
  }

  /** Save one set, including turn cleanup when it is deleted. */
  async function saveSet(id: string, before?: CabinetSet, after?: CabinetSet) {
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

  return {
    damaged,
    readable: database !== undefined,
    hasNewerSave,
    adoptNewerSave,
    hasPendingWrite: () => queuedWrites > 0,
    hasUnsavedWorkspace: () => workspaceUnsaved,
    workspace: { state, save: saveWorkspace, saveClass, saveProposal, settleClocks },
    cabinet,
    exportBackup,
    /** Replace all teaching data with a validated backup. */
    async restore(backup: ParsedBackup) {
      if (binding) return "unavailable" as const;
      const workspace = resumeBackupClocks(backup.workspace, backup.savedAt);
      if (!workspace) return "invalid" as const;
      const ocenomat = structuredClone(backup.ocenomat);
      return write(() => ({ workspace, ocenomat }), { restore: true });
    },
  };
}
