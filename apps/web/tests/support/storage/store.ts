import assert from "node:assert/strict";
import type { TestContext as NodeTestContext } from "node:test";
// Live subscriptions need IndexedDB globals before the storage module loads.
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import type {
  CommitResult,
  PendingEncodeInput,
  PendingEncoder,
  StoreAdmin,
  StoreProfile,
} from "../../../src/storage/index.ts";
import * as storage from "../../../src/storage/index.ts";

export interface TestOpenOptions {
  readonly generation?: string;
  readonly encodePending?: PendingEncoder;
  readonly newId?: () => string;
}

export function encodeBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function bytesToText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function assertPendingEncodeInputShape(input: PendingEncodeInput): void {
  assert.deepEqual(
    Object.keys(input).sort(),
    input.gameBases === undefined
      ? ["batchId", "generation", "plan"]
      : ["batchId", "gameBases", "generation", "plan"],
  );
  const { plan } = input;
  assert.deepEqual(Object.keys(plan).sort(), ["changes", "guards"]);
  assert.ok(Array.isArray(plan.changes));
  assert.ok(Array.isArray(plan.guards));
  if (input.gameBases !== undefined) {
    assert.ok(Array.isArray(input.gameBases));
    for (const base of input.gameBases) {
      assert.deepEqual(Object.keys(base).sort(), ["gameId", "value"]);
    }
  }
}

export function fixturePendingEncoder(input: PendingEncodeInput): Uint8Array {
  assertPendingEncodeInputShape(input);
  return encodeBytes(`fixture:${input.generation}:${input.batchId}:${input.plan.changes.length}`);
}

export interface TestContext {
  readonly storage: typeof storage;
  readonly factory: IDBFactory;
  open(profile?: StoreProfile, options?: TestOpenOptions): Promise<StoreAdmin>;
}

/** Each test owns a database factory. Handles opened by the same test share its data. */
export function createTestContext(t: NodeTestContext): TestContext {
  const factory = new IDBFactory();
  const admins: StoreAdmin[] = [];
  t.after(() => {
    for (const admin of admins) admin.close();
  });
  return {
    storage,
    factory,
    async open(profile: StoreProfile = { kind: "unpaired" }, options: TestOpenOptions = {}) {
      const baseOptions = {
        indexedDB: factory,
        IDBKeyRange,
        ...(options.generation === undefined ? {} : { generation: options.generation }),
        ...(options.newId === undefined ? {} : { newId: options.newId }),
      };
      const admin =
        profile.kind === "enrolled"
          ? await storage.openClassroomStore(profile, {
              ...baseOptions,
              encodePending: options.encodePending ?? fixturePendingEncoder,
            })
          : await storage.openClassroomStore(profile, baseOptions);
      admins.push(admin);
      return admin;
    },
  };
}

export function commitToken(result: CommitResult): string {
  const first = result.changes[0];
  if (!first) {
    throw new Error("Expected at least one committed record change.");
  }
  return first.token;
}

export async function rejectionOf(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the operation to reject.");
}
