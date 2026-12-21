import { IDBKeyRange, IDBIndex, IDBObjectStore } from "fake-indexeddb";
export interface IdbCall {
  readonly transaction: number;
  readonly store: string;
  readonly index: string | null;
  readonly method: string;
  readonly key: unknown;
  readonly range: { readonly lower: unknown; readonly upper: unknown } | undefined;
}

export interface IdbSpy {
  readonly calls: readonly IdbCall[];
  clear(): void;
  restore(): void;
}

function readRange(value: unknown): { lower: unknown; upper: unknown } | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  if ("lower" in value && "upper" in value) {
    const range = value as { lower: unknown; upper: unknown };
    return { lower: range.lower, upper: range.upper };
  }
  return undefined;
}

function rangeFromArgument(
  value: unknown,
): { readonly lower: unknown; readonly upper: unknown } | undefined {
  const direct = readRange(value);
  if (direct) {
    return direct;
  }
  if (typeof value === "object" && value !== null && "query" in value) {
    return readRange((value as { query?: unknown }).query);
  }
  return undefined;
}

type Instrumented = { prototype: Record<string, (...args: unknown[]) => unknown> };
const objectStoreModule = IDBObjectStore as unknown as Instrumented;
const indexModule = IDBIndex as unknown as Instrumented;

export function installIdbSpy(afterRequest?: (call: IdbCall) => void): IdbSpy {
  const calls: IdbCall[] = [];
  const transactions = new Map<IDBTransaction, number>();
  function transactionId(tx: IDBTransaction) {
    if (!transactions.has(tx)) transactions.set(tx, transactions.size);
    return transactions.get(tx)!;
  }
  const restores: Array<() => void> = [];
  const storeMethods = [
    "get",
    "getAll",
    "getAllKeys",
    "getKey",
    "openCursor",
    "openKeyCursor",
    "put",
    "add",
    "delete",
    "clear",
  ];
  const indexMethods = [
    "get",
    "getAll",
    "getAllKeys",
    "getKey",
    "openCursor",
    "openKeyCursor",
    "count",
  ];

  function wrap(
    target: Record<string, (...args: unknown[]) => unknown>,
    method: string,
    describe: (thisValue: unknown, methodName: string, args: unknown[]) => IdbCall,
  ): void {
    const original = target[method];
    if (typeof original !== "function") {
      return;
    }
    const replacement = function (this: unknown, ...args: unknown[]): unknown {
      const call = describe(this, method, args);
      calls.push(call);
      const result = original.apply(this, args);
      afterRequest?.(call);
      return result;
    };
    target[method] = replacement;
    restores.push(() => {
      target[method] = original;
    });
  }

  for (const method of storeMethods) {
    wrap(objectStoreModule.prototype, method, (thisValue, methodName, args) => {
      const store = thisValue as IDBObjectStore;
      const first = args[0];
      return {
        store: store.name,
        transaction: transactionId(store.transaction),
        index: null,
        method: methodName,
        key:
          methodName === "get" || methodName === "getKey" || methodName === "delete"
            ? first
            : undefined,
        range: rangeFromArgument(first),
      };
    });
  }

  for (const method of indexMethods) {
    wrap(indexModule.prototype, method, (thisValue, methodName, args) => {
      const index = thisValue as IDBIndex;
      const first = args[0];
      return {
        store: index.objectStore.name,
        transaction: transactionId(index.objectStore.transaction),
        index: index.name,
        method: methodName,
        key: methodName === "get" || methodName === "getKey" ? first : undefined,
        range: rangeFromArgument(first),
      };
    });
  }

  return {
    calls,
    clear() {
      calls.length = 0;
    },
    restore() {
      for (const restore of restores.splice(0)) {
        restore();
      }
    },
  };
}

export interface IdbFaultInjector {
  setFailure(
    failure: { readonly store: string; readonly method: string; readonly error: Error } | null,
  ): void;
  restore(): void;
}

export function installIdbFaultInjector(): IdbFaultInjector {
  let failure: { readonly store: string; readonly method: string; readonly error: Error } | null =
    null;
  const restores: Array<() => void> = [];
  for (const method of ["put", "delete", "add"]) {
    const original = objectStoreModule.prototype[method];
    if (typeof original !== "function") {
      continue;
    }
    objectStoreModule.prototype[method] = function (
      this: { name: string },
      ...args: unknown[]
    ): unknown {
      if (failure && failure.store === this.name && failure.method === method) {
        throw failure.error;
      }
      return original.apply(this, args);
    };
    restores.push(() => {
      objectStoreModule.prototype[method] = original;
    });
  }
  return {
    setFailure(next) {
      failure = next;
    },
    restore() {
      for (const restore of restores.splice(0)) {
        restore();
      }
    },
  };
}

export async function withStoredDatabase<T>(
  factory: IDBFactory,
  action: (db: import("../../../src/storage/schema.ts").StorageDatabase) => Promise<T>,
): Promise<T> {
  const databases = await factory.databases();
  const info = databases[0];
  if (!info || !info.name || info.version === undefined) {
    throw new Error("Expected one existing database.");
  }
  const schemaModule = await import("../../../src/storage/schema.ts");
  const db = new schemaModule.StorageDatabase(info.name, {
    indexedDB: factory,
    IDBKeyRange,
  });
  await db.open();
  try {
    return await action(db);
  } finally {
    db.close();
  }
}

export async function replaceStoredMetaGeneration(
  factory: IDBFactory,
  generation: string,
): Promise<void> {
  await withStoredDatabase(factory, async (db) => {
    await db.transaction("rw", db.meta, async () => {
      await db.meta.put({ id: "generation", generation });
    });
  });
}
