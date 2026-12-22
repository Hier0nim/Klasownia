import { GuardConflictError } from "../storage/errors.ts";
import type {
  ClassroomStore,
  RecordChange,
  ScopedRefOf,
  StoredRecordFor,
  TransactionRequest,
} from "../storage/types.ts";

type ToolKind = "timer" | "game" | "cabinet";

// Validation can reorder object fields. Array order still determines fixtures and turns.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a))
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return (
    Object.keys(left).every((key) => sameValue(left[key], right[key])) &&
    Object.keys(right).every((key) => right[key] === undefined || Object.hasOwn(left, key))
  );
}

export function toolError(error: unknown) {
  return error instanceof GuardConflictError
    ? "Dane zmieniły się w innej karcie. Sprawdź je i ponów zmianę."
    : "Nie udało się zapisać zmian. Spróbuj ponownie.";
}

/** Serialize rapid commands from this tab only. A failed command invalidates its successors. */
export function writeQueue(failed: (error: unknown) => void) {
  let pending: Promise<void> | undefined;
  function run(action: () => Promise<void>) {
    const task = pending ? pending.then(action) : action();
    pending = task;
    void task.then(
      () => {
        if (pending === task) pending = undefined;
      },
      (error: unknown) => {
        if (pending !== task) return;
        pending = undefined;
        failed(error);
      },
    );
    return task;
  }
  return {
    run,
    busy: () => !!pending,
    async flush() {
      while (pending) await pending;
    },
  };
}

/** A tool may show many records. Only changed items belong in its transaction. */
export async function openTool<K extends ToolKind>(
  store: ClassroomStore,
  scope: ScopedRefOf<K>,
  id: (value: StoredRecordFor<K>["value"]) => string,
  publish: (values: StoredRecordFor<K>["value"][], unchanged: ReadonlySet<string>) => void,
  failed: (error: unknown) => void,
) {
  type Value = StoredRecordFor<K>["value"];
  const rows = new Map<string, { value: Value; version: string }>();
  let optimistic = false;
  const queue = writeQueue((error) => {
    failed(error);
    // A staged proposal never changed the UI. Keep the editor's identity guard on retry.
    void reload(optimistic).catch(failed);
  });
  let missedUpdate = false;
  let closed = false;

  function accept(incoming: readonly StoredRecordFor<K>[], force = false) {
    if (closed) return;
    if (queue.busy()) {
      missedUpdate = true;
      return;
    }
    const unchanged = new Set(
      incoming
        .filter((row) => {
          const previous = rows.get(id(row.value));
          if (force || previous?.version !== row.version) return false;
          // A complete pull can reconcile the local game under its existing token.
          return scope.kind !== "game" || sameValue(previous.value, row.value);
        })
        .map((row) => id(row.value)),
    );
    if (!force && incoming.length === rows.size && unchanged.size === rows.size) return;
    rows.clear();
    for (const row of incoming) rows.set(id(row.value), row);
    publish(structuredClone(incoming.map((row) => row.value)), unchanged);
  }
  async function reload(force = true) {
    accept(await store.list<K>(scope), force);
  }
  await reload();
  const stop = store.subscribe<K>(scope, (items) => accept(items), { onError: failed });

  function save(
    values: readonly Value[],
    {
      related,
      remove,
      staged = !!related,
    }: { related?: TransactionRequest; remove?: string; staged?: boolean } = {},
  ) {
    // Capture before the next button press can mutate the displayed object.
    const next = new Map(structuredClone(values).map((value) => [id(value), value]));
    const task = queue.run(async () => {
      optimistic = !staged;
      const changes: RecordChange[] = [];
      const guards = [...(related?.guards ?? [])];
      const keys: string[] = [];
      for (const [key, value] of next) {
        const old = rows.get(key);
        const target: RecordChange["target"] =
          scope.kind === "game"
            ? { kind: "game", gameId: key }
            : scope.kind === "cabinet"
              ? { kind: "cabinet", cabinetId: key }
              : { kind: "timer" };
        if (old && sameValue(value, old.value)) {
          // A related attendance edit still depends on the round shown in the form.
          if (related?.changes.length) guards.push({ target, expected: old.version });
          continue;
        }
        // The scope fixes both the target and value type for this collection.
        changes.push({
          op: "put",
          target,
          expected: old?.version ?? "absent",
          value,
        } as RecordChange);
        keys.push(key);
      }
      // Only an explicit delete removes a row. A view may show a subset of the records.
      if (scope.kind !== "timer" && remove) {
        const row = rows.get(remove);
        if (row) {
          changes.push(
            scope.kind === "game"
              ? { op: "remove", target: { kind: "game", gameId: remove }, expected: row.version }
              : {
                  op: "remove",
                  target: { kind: "cabinet", cabinetId: remove },
                  expected: row.version,
                },
          );
          keys.push(remove);
        }
      }
      if (!changes.length && !related?.changes.length) return;
      const result = await store.transact({
        fence: related?.fence ?? store.fence,
        guards,
        changes: related ? [...changes, ...related.changes] : changes,
      });
      result.changes.slice(0, keys.length).forEach(({ token, op }, index) => {
        const key = keys[index];
        if (op === "remove") rows.delete(key);
        else rows.set(key, { value: next.get(key)!, version: token });
      });
    });
    void task
      .then(
        async () => {
          if (closed || queue.busy() || !missedUpdate) return;
          missedUpdate = false;
          accept(await store.list<K>(scope));
        },
        () => {},
      )
      .catch(failed);
    return task;
  }
  return {
    save,
    busy: queue.busy,
    flush: queue.flush,
    reload,
    close() {
      closed = true;
      stop();
    },
  };
}
