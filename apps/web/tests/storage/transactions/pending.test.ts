import test from "node:test";
import assert from "node:assert/strict";
import type {
  PendingEncodeInput,
  PendingEncoder,
  TransactionRequest,
} from "../../../src/storage/index.ts";
import { IDBKeyRange } from "fake-indexeddb";
import {
  assertPendingEncodeInputShape,
  bytesToText,
  commitToken,
  createTestContext,
  encodeBytes,
  fixturePendingEncoder,
  rejectionOf,
} from "../../support/storage/store.ts";
import {
  drawRef,
  emptyDraw,
  groupInitChanges,
  profileRef,
  profileValue,
  scopeRef,
  scopeValue,
  uuid,
} from "../../support/records.ts";

const groupA = uuid(1);
const groupB = uuid(2);
const participantA = uuid(3);
const workspaceA = uuid(9);
const workspaceB = uuid(10);

test("commits records, revision and enrolled pending bytes atomically", async (t) => {
  const ctx = createTestContext(t);
  const generation = uuid(30);
  let encodedInput: PendingEncodeInput | undefined;
  const encoder: PendingEncoder = (input) => {
    assertPendingEncodeInputShape(input);
    encodedInput = input;
    return encodeBytes("encoded-batch");
  };
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation, encodePending: encoder },
  );
  const store = admin.store;
  const observation = await store.observe([profileRef(groupB, participantA)]);
  const changes = groupInitChanges(groupA, participantA, "Ola 1");
  const result = await store.transact({
    fence: observation.fence,
    guards: observation.guards,
    changes,
  });

  assert.deepEqual(Object.keys(result).sort(), ["changes", "revision"]);
  assert.equal(result.revision, 1);
  const version = commitToken(result);
  assert.deepEqual(
    result.changes,
    changes.map((change) => ({ op: change.op, target: change.target, token: version })),
  );
  assert.equal(await store.getRevision(), 1);
  assert.deepEqual(await store.read(drawRef(groupA)), {
    kind: "draw",
    target: drawRef(groupA),
    value: emptyDraw(),
    version,
  });
  assert.deepEqual(await store.read(profileRef(groupA, participantA)), {
    kind: "profile",
    target: profileRef(groupA, participantA),
    value: profileValue("Ola 1"),
    version,
  });

  assert.ok(encodedInput);
  assert.equal(encodedInput.generation, generation);
  assert.equal(encodedInput.batchId, version);
  assert.deepEqual(Object.keys(encodedInput).sort(), ["batchId", "generation", "plan"]);
  assert.deepEqual(Object.keys(encodedInput.plan).sort(), ["changes", "guards"]);
  assert.deepEqual(encodedInput.plan.changes, changes);
  assert.deepEqual(encodedInput.plan.guards, observation.guards);

  const storedPending = await admin.getPending(version);
  assert.equal(storedPending?.revision, 1);
  assert.equal(bytesToText(storedPending!.bytes), "encoded-batch");
  assert.deepEqual(await admin.listPending(), [storedPending]);
});

test("exposes a feature facade without pending capability and never queues unpaired writes", async (t) => {
  const ctx = createTestContext(t);
  const unpairedAdmin = await ctx.open({ kind: "unpaired" });
  const enrolledAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation: uuid(31), encodePending: fixturePendingEncoder },
  );
  for (const store of [unpairedAdmin.store, enrolledAdmin.store]) {
    assert.equal("getPending" in store, false);
    assert.equal("listPending" in store, false);
    assert.equal("close" in store, false);
  }

  const unpairedResult = await unpairedAdmin.store.transact({
    fence: unpairedAdmin.store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "A"),
  });
  const enrolledResult = await enrolledAdmin.store.transact({
    fence: enrolledAdmin.store.fence,
    guards: [],
    changes: groupInitChanges(groupB, participantA, "B"),
  });
  assert.deepEqual(Object.keys(unpairedResult).sort(), ["changes", "revision"]);
  assert.deepEqual(Object.keys(enrolledResult).sort(), ["changes", "revision"]);
  assert.equal("batchId" in unpairedResult, false);
  assert.equal("pendingBatchId" in enrolledResult, false);

  assert.deepEqual(await unpairedAdmin.listPending(), []);
  assert.equal(await unpairedAdmin.getPending(commitToken(unpairedResult)), undefined);
  const enrolledPending = await enrolledAdmin.listPending();
  assert.equal(enrolledPending.length, 1);
  assert.equal(enrolledPending[0]?.batchId, commitToken(enrolledResult));

  const forbiddenPending = await rejectionOf(() =>
    unpairedAdmin.store.transact({
      fence: unpairedAdmin.store.fence,
      guards: [],
      changes: [],
      pending: { batchId: uuid(32), bytes: encodeBytes("nope") },
    } as unknown as TransactionRequest),
  );
  assert.ok(forbiddenPending instanceof ctx.storage.ValidationError);
  assert.deepEqual(await unpairedAdmin.listPending(), []);

  const missingEncoder = await rejectionOf(() =>
    ctx.storage.openClassroomStore({ kind: "enrolled", workspaceId: workspaceB }, {
      indexedDB: ctx.factory,
      IDBKeyRange,
    } as never),
  );
  assert.ok(missingEncoder instanceof ctx.storage.ValidationError);

  const forbiddenEncoder = await rejectionOf(() =>
    ctx.storage.openClassroomStore({ kind: "unpaired" }, {
      indexedDB: ctx.factory,
      IDBKeyRange,
      encodePending: fixturePendingEncoder,
    } as never),
  );
  assert.ok(forbiddenEncoder instanceof ctx.storage.ValidationError);
});

for (const failure of ["throws", "returns empty bytes"]) {
  test(`rolls back records when the enrolled encoder ${failure}`, async (t) => {
    const ctx = createTestContext(t);
    let failEncoder = true;
    const admin = await ctx.open(
      { kind: "enrolled", workspaceId: workspaceA },
      {
        generation: uuid(38),
        encodePending: (input) => {
          assertPendingEncodeInputShape(input);
          if (failEncoder) {
            if (failure === "returns empty bytes") return new Uint8Array();
            throw new Error("encoder failed");
          }
          return fixturePendingEncoder(input);
        },
      },
    );
    const store = admin.store;
    const observation = await store.observe([profileRef(groupB, participantA)]);
    const error = await rejectionOf(() =>
      store.transact({
        fence: observation.fence,
        guards: observation.guards,
        changes: groupInitChanges(groupA, participantA, "Ola"),
      }),
    );
    assert.match(String(error), failure === "throws" ? /encoder failed/ : /non-empty Uint8Array/);
    assert.equal(await store.getRevision(), 0);
    assert.equal(await store.read(profileRef(groupA, participantA)), undefined);
    assert.deepEqual(await admin.listPending(), []);

    failEncoder = false;
    const committed = await store.transact({
      fence: observation.fence,
      guards: observation.guards,
      changes: groupInitChanges(groupA, participantA, "Ola"),
    });
    assert.equal(committed.revision, 1);
    assert.equal((await admin.listPending()).length, 1);
  });
}

test("invokes the encoder with a cloned plan, generated batch ID and generation", async (t) => {
  const ctx = createTestContext(t);
  const generation = uuid(39);
  let captured: PendingEncodeInput | undefined;
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    {
      generation,
      encodePending: (input) => {
        assertPendingEncodeInputShape(input);
        captured = input;
        const change = input.plan.changes[0];
        if (change && change.op === "put" && change.target.kind === "scope") {
          (change.value as { scope: string }).scope = "MUTATED BY ENCODER";
        }
        return encodeBytes(`encoded:${input.batchId}:${input.generation}`);
      },
    },
  );
  const store = admin.store;
  const result = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
  });
  const version = commitToken(result);
  assert.ok(captured);
  assert.equal(captured.batchId, version);
  assert.equal(captured.generation, generation);
  assert.notEqual(version, generation);
  assert.deepEqual((await store.read(scopeRef(groupA)))?.value, scopeValue("named", "losik"));
  assert.equal(
    bytesToText((await admin.getPending(version))!.bytes),
    `encoded:${version}:${generation}`,
  );
});

test("keeps pending bytes immutable and rejects a duplicate generated batch ID", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const fixedBatchId = uuid(40);
  let encoderCalls = 0;
  let returnedBytes: Uint8Array | undefined;
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    {
      generation: uuid(41),
      newId: () => fixedBatchId,
      encodePending: (input) => {
        assertPendingEncodeInputShape(input);
        encoderCalls += 1;
        returnedBytes = encodeBytes("oryginał");
        return returnedBytes;
      },
    },
  );
  const store = admin.store;
  const committed = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
  });
  assert.equal(commitToken(committed), fixedBatchId);
  assert.equal(encoderCalls, 1);
  assert.equal(bytesToText((await admin.getPending(fixedBatchId))!.bytes), "oryginał");

  returnedBytes![0] = 0;
  assert.equal(bytesToText((await admin.getPending(fixedBatchId))!.bytes), "oryginał");
  const returned = (await admin.getPending(fixedBatchId))!.bytes;
  returned[0] = 0;
  assert.equal(bytesToText((await admin.getPending(fixedBatchId))!.bytes), "oryginał");

  const duplicate = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupB, participantA, "Nowa"),
    }),
  );
  assert.ok(duplicate instanceof storage.PendingBatchConflictError);
  assert.equal(duplicate.batchId, fixedBatchId);
  assert.equal(encoderCalls, 1);
  assert.equal(await store.read(profileRef(groupB, participantA)), undefined);
  assert.equal(await store.getRevision(), 1);
  assert.equal(bytesToText((await admin.getPending(fixedBatchId))!.bytes), "oryginał");
});
