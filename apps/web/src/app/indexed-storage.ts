import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from "idb";
import { createBackup, resumeBackupClocks, type ParsedBackup } from "./backup.ts";
import {
  initialState as initialCabinets,
  MAX_MACHINES,
  validateState,
} from "../features/ocenomat/model.ts";
import type { CabinetSet, CabinetState } from "../features/ocenomat/types.ts";
import { initialWorkspace } from "./storage.ts";
import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";
import type { SavedClass } from "./workspace-schema.ts";
import { updateTimer } from "../features/cyk/timing.ts";
import { expireMatchClocks } from "../features/gramy/session.ts";

type SaveResult = "saved" | "stale" | "damaged" | "unavailable";
type TeachingData = Pick<ParsedBackup, "workspace" | "ocenomat">;

interface KlasowniaDatabase extends DBSchema {
  snapshots: {
    key: "teaching" | "revision" | "restore-revision";
    value: string | number;
  };
}

type Database = IDBPDatabase<KlasowniaDatabase>;
type Mode = "readonly" | "readwrite";
type Store<Access extends Mode = Mode> = IDBPObjectStore<
  KlasowniaDatabase,
  ["snapshots"],
  "snapshots",
  Access
>;

export const databaseName = "klasownia-app";

/** Open snapshot storage, leaving any pre-release records untouched. */
async function openDatabase(name: string): Promise<Database> {
  let rejectBlocked: (error: Error) => void = () => {};
  const blocked = new Promise<never>((_, reject) => {
    rejectBlocked = reject;
  });
  const opening = openDB<KlasowniaDatabase>(name, 2, {
    upgrade(db) {
      db.createObjectStore("snapshots");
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
  return Promise.race([opening, blocked]);
}

/** Wait for the transaction to commit. Work must await only IndexedDB requests. */
async function transaction<Access extends Mode, T>(
  database: Database,
  mode: Access,
  work: (store: Store<Access>) => Promise<T>,
) {
  const tx = database.transaction("snapshots", mode);
  try {
    const [value] = await Promise.all([work(tx.store), tx.done]);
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

/** Encode the teaching data. Its format version is independent of the backup format. */
function encode(data: TeachingData) {
  return JSON.stringify({ version: 1, workspace: data.workspace, ocenomat: data.ocenomat });
}

/** Validate both teaching modules before exposing a saved snapshot to the app. */
function decode(contents: string): TeachingData {
  const data = parseSavedJson(contents);
  if (!record(data) || data.version !== 1) throw new Error("Invalid teaching snapshot");
  return { workspace: decodeWorkspace(data.workspace), ocenomat: validateState(data.ocenomat) };
}

/** Read the revision without copying the whole workspace. */
async function readRevision(store: Store, key: "revision" | "restore-revision" = "revision") {
  const revision = await store.get(key);
  return typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0
    ? revision
    : 0;
}

/** Replace or remove exactly the item that was opened for editing. */
function replaceItem<T extends { id: string }>(items: T[], id: string, before?: T, after?: T) {
  const current = items.find((item) => item.id === id);
  if (JSON.stringify(current) !== JSON.stringify(before)) return null;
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

/** Open one teaching save. onChange runs only after a changed snapshot commits. */
export async function openPersistence(options: { name?: string; onChange?: () => void } = {}) {
  let committed: TeachingData = {
    workspace: initialWorkspace(false),
    ocenomat: { activeId: null, machines: [] },
  };
  let database: Database | undefined;
  let revision = 0;
  let damaged: string | null = null;
  try {
    database = await openDatabase(options.name ?? databaseName);
    const save = await transaction(database, "readwrite", async (store) => {
      const current = await store.get("teaching");
      if (current !== undefined) return { contents: current, revision: await readRevision(store) };
      const sample = encode({ workspace: initialWorkspace(true), ocenomat: initialCabinets() });
      await store.put(sample, "teaching");
      await store.put(1, "revision");
      return { contents: sample, revision: 1 };
    });
    revision = save.revision;
    try {
      if (typeof save.contents !== "string") throw new Error("Invalid teaching snapshot");
      committed = decode(save.contents);
    } catch {
      damaged = typeof save.contents === "string" ? save.contents : JSON.stringify(save.contents);
    }
  } catch {
    database?.close();
    database = undefined;
  }

  // The controllers can edit a draft without publishing it as part of another tool's save.
  const state = structuredClone(committed.workspace);
  const cabinet = { state: structuredClone(committed.ocenomat), saveSet };
  let contents = damaged === null ? encode(committed) : null;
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
          const result = await transaction(database, "readwrite", async (store) => {
            const latest = await readRevision(store);
            const newer = latest !== revision;
            if (newer && (!itemEdit || (await readRevision(store, "restore-revision")) > revision))
              return null;
            const original = newer ? await store.get("teaching") : contents;
            if (newer && typeof original !== "string") return null;
            const base = newer && typeof original === "string" ? decode(original) : committed;
            const next = prepare(base);
            if (!next) return null;
            const serialized = encode(next);
            const changed = restore || serialized !== (newer ? encode(base) : original);
            if (changed) {
              await store.put(serialized, "teaching");
              await store.put(latest + 1, "revision");
              if (restore) await store.put(latest + 1, "restore-revision");
            }
            return { changed, next, serialized, newer };
          });
          if (!result) return "stale";
          changed = result.changed;
          // Other controllers still display the old workspace until they adopt it.
          if (changed && !result.newer) {
            revision++;
            contents = result.serialized;
            committed = result.next;
          }
          restored = restore;
          saved?.();
        } catch {
          return "unavailable";
        }
        if (changed) options.onChange?.();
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
      return (await transaction(database, "readonly", readRevision)) > revision;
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
      const saved = await transaction(database, "readonly", async (store) => {
        const latest = await readRevision(store);
        return {
          revision: latest,
          contents:
            latest > startingRevision || discardWorkspace ? await store.get("teaching") : undefined,
        };
      });
      nextRevision = saved.revision;
      if (typeof saved.contents !== "string") return false;
      next = decode(saved.contents);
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
    contents = encode(next);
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
    return write((base) => ({ ...base, workspace: proposal }), {
      saved() {
        installWorkspace(proposal);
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
    let conflict: "conflict" | "limit" | undefined;
    const result = await write(
      (base) => {
        const machines = replaceItem(base.ocenomat.machines, id, expected, replacement);
        if (!machines || machines.length > MAX_MACHINES) {
          conflict = machines ? "limit" : "conflict";
          return null;
        }
        const activeId =
          machines.find((set) => set.id === base.ocenomat.activeId)?.id ?? machines[0]?.id ?? null;
        return {
          workspace: replacement
            ? base.workspace
            : withoutTurns(base.workspace, (setId) => setId === id),
          ocenomat: { activeId, machines },
        };
      },
      {
        itemEdit: true,
        saved() {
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
    const saved = await database.get("snapshots", "teaching");
    if (typeof saved !== "string") throw new Error("Missing teaching snapshot");
    const current = decode(saved);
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
    /** Replace the teaching snapshot with a validated backup. */
    async restore(backup: ParsedBackup) {
      const workspace = resumeBackupClocks(backup.workspace, backup.savedAt);
      if (!workspace) return "invalid" as const;
      return write(() => ({ workspace, ocenomat: backup.ocenomat }), { restore: true });
    },
  };
}
