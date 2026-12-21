import test from "node:test";
import assert from "node:assert/strict";
import type { PendingEncoder, StoreAdmin } from "../../../src/storage/index.ts";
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
  groupInitChanges,
  groupProfileGuards,
  profileRef,
  profileValue,
  scopeRef,
  uuid,
} from "../../support/records.ts";
import {
  installIdbFaultInjector,
  installIdbSpy,
  withStoredDatabase,
} from "../../support/storage/indexed-db.ts";

const groupA = uuid(1);
const participantA = uuid(3);
const workspaceA = uuid(9);
const recoveryKeyOne = uuid(20);
const recoveryKeyTwo = uuid(21);
const recoveryKeyThree = uuid(22);

test("aborts every effect when cancellation is signalled before commit", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation: uuid(36), encodePending: fixturePendingEncoder },
  );
  const store = admin.store;
  const controller = new AbortController();
  controller.abort();
  const draft = { text: "nie wysyłaj" };

  const error = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola"),
      recoveries: [
        {
          op: "put",
          key: recoveryKeyOne,
          owner: groupA,
          expected: "absent",
          value: draft,
        },
      ],
      signal: controller.signal,
    }),
  );

  assert.ok(error instanceof storage.TransactionAbortedError);
  assert.equal(await store.getRevision(), 0);
  assert.equal(await store.read(profileRef(groupA, participantA)), undefined);
  assert.equal(await store.read(scopeRef(groupA)), undefined);
  assert.equal(await store.getRecovery(recoveryKeyOne), undefined);
  assert.deepEqual(await admin.listPending(), []);
  assert.deepEqual(draft, { text: "nie wysyłaj" });
});

test("abort at the final revision request rolls back pending bytes, recovery and batch reservation", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    {
      generation: uuid(36),
      newId: () => uuid(37),
    },
  );
  const { store } = admin;
  const controller = new AbortController();
  const plan = {
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola"),
    recoveries: [
      {
        op: "put",
        key: recoveryKeyOne,
        owner: groupA,
        expected: "absent",
        value: { text: "draft" },
      },
    ],
  } as const;
  const spy = installIdbSpy((call) => {
    if (call.store === "meta" && call.method === "put") controller.abort();
  });
  try {
    await assert.rejects(store.transact({ ...plan, signal: controller.signal }), {
      name: "TransactionAbortedError",
    });
  } finally {
    spy.restore();
  }
  assert.equal(await store.getRevision(), 0);
  assert.equal(await store.read(scopeRef(groupA)), undefined);
  assert.equal(await store.getRecovery(recoveryKeyOne), undefined);
  assert.deepEqual(await admin.listPending(), []);
  assert.equal((await store.transact(plan)).revision, 1);
});

test("rolls back records, recovery and pending when a later write fails", async (t) => {
  const ctx = createTestContext(t);
  const injector = installIdbFaultInjector();
  try {
    const admin = await ctx.open(
      { kind: "enrolled", workspaceId: workspaceA },
      { generation: uuid(37), encodePending: fixturePendingEncoder },
    );
    const store = admin.store;
    const first = await store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
      recoveries: [
        {
          op: "put",
          key: recoveryKeyOne,
          owner: groupA,
          expected: "absent",
          value: { text: "stare" },
        },
      ],
    });
    const versionOne = commitToken(first);
    assert.equal(first.revision, 1);
    const baselinePending = await admin.listPending();
    assert.equal(baselinePending.length, 1);
    assert.equal(baselinePending[0]?.batchId, versionOne);

    injector.setFailure({
      store: "pending",
      method: "put",
      error: new DOMException("No room for pending batch.", "QuotaExceededError"),
    });
    const outboxFailure = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: groupProfileGuards(groupA, versionOne),
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected: versionOne,
            value: profileValue("Ola 2"),
          },
        ],
        recoveries: [
          {
            op: "put",
            key: recoveryKeyTwo,
            owner: groupA,
            expected: "absent",
            value: { text: "nowe" },
          },
        ],
      }),
    );
    assert.ok(outboxFailure instanceof Error);
    assert.equal(await store.getRevision(), 1);
    assert.equal((await store.read(profileRef(groupA, participantA)))?.value.displayName, "Ola 1");
    assert.deepEqual((await store.getRecovery(recoveryKeyOne))?.value, { text: "stare" });
    assert.equal(await store.getRecovery(recoveryKeyTwo), undefined);
    assert.equal((await admin.listPending()).length, 1);
    assert.equal(
      bytesToText((await admin.getPending(versionOne))!.bytes),
      bytesToText(baselinePending[0]!.bytes),
    );

    injector.setFailure({
      store: "meta",
      method: "put",
      error: new DOMException("No room for metadata.", "QuotaExceededError"),
    });
    const metaFailure = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: groupProfileGuards(groupA, versionOne),
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected: versionOne,
            value: profileValue("Ola 3"),
          },
        ],
        recoveries: [
          {
            op: "put",
            key: recoveryKeyThree,
            owner: groupA,
            expected: "absent",
            value: { text: "trzecie" },
          },
        ],
      }),
    );
    assert.ok(metaFailure instanceof Error);
    assert.equal(await store.getRevision(), 1);
    assert.equal((await store.read(profileRef(groupA, participantA)))?.value.displayName, "Ola 1");
    assert.equal(await store.getRecovery(recoveryKeyTwo), undefined);
    assert.equal(await store.getRecovery(recoveryKeyThree), undefined);
    assert.equal((await admin.listPending()).length, 1);

    injector.setFailure(null);
    const retry = await store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, versionOne),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: versionOne,
          value: profileValue("Ola 4"),
        },
      ],
      recoveries: [
        {
          op: "put",
          key: recoveryKeyTwo,
          owner: groupA,
          expected: "absent",
          value: { text: "nowe" },
        },
      ],
    });
    assert.equal(retry.revision, 2);
    assert.equal((await store.read(profileRef(groupA, participantA)))?.value.displayName, "Ola 4");
    assert.equal((await admin.listPending()).length, 2);
  } finally {
    injector.restore();
  }
});

test("closes by aborting an in-flight transaction after entry and before commit", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  let closeInsideEncoder = false;
  let admin: StoreAdmin | undefined;
  const encoder: PendingEncoder = (input) => {
    assertPendingEncodeInputShape(input);
    if (closeInsideEncoder) {
      admin!.close();
    }
    return encodeBytes("pending");
  };
  admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation: uuid(42), encodePending: encoder },
  );
  const store = admin.store;
  const baseline = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
    recoveries: [
      {
        op: "put",
        key: recoveryKeyOne,
        owner: groupA,
        expected: "absent",
        value: { text: "stare" },
      },
    ],
  });
  const baselineVersion = commitToken(baseline);
  const baselinePending = await admin.listPending();
  assert.equal(baselinePending.length, 1);

  closeInsideEncoder = true;
  const error = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, baselineVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: baselineVersion,
          value: profileValue("Ola 2"),
        },
      ],
      recoveries: [
        {
          op: "put",
          key: recoveryKeyTwo,
          owner: groupA,
          expected: "absent",
          value: { text: "nowe" },
        },
      ],
    }),
  );
  assert.ok(error instanceof storage.StoreClosedError);

  const reopened = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation: uuid(42), encodePending: encoder },
  );
  assert.equal(await reopened.store.getRevision(), 1);
  assert.equal(
    (await reopened.store.read(profileRef(groupA, participantA)))?.value.displayName,
    "Ola 1",
  );
  assert.equal(
    (await reopened.store.read(profileRef(groupA, participantA)))?.version,
    baselineVersion,
  );
  assert.deepEqual((await reopened.store.getRecovery(recoveryKeyOne))?.value, {
    text: "stare",
  });
  assert.equal(await reopened.store.getRecovery(recoveryKeyTwo), undefined);
  assert.equal((await reopened.listPending()).length, 1);
  assert.equal((await reopened.listPending())[0]?.batchId, baselineVersion);
});

test("rejects revision overflow before encoding or writing and preserves populated state", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  let encoderCalls = 0;
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    {
      generation: uuid(70),
      encodePending: (input) => {
        encoderCalls += 1;
        assertPendingEncodeInputShape(input);
        return encodeBytes(`encoded:${input.batchId}`);
      },
    },
  );
  const store = admin.store;
  const written = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
    recoveries: [
      {
        op: "put",
        key: recoveryKeyOne,
        owner: groupA,
        expected: "absent",
        value: { text: "zachowaj" },
      },
    ],
  });
  const version = commitToken(written);
  assert.equal(written.revision, 1);
  assert.equal(encoderCalls, 1);
  const pendingBefore = await admin.listPending();
  const profileBefore = await store.read(profileRef(groupA, participantA));
  const drawBefore = await store.read(drawRef(groupA));
  const recoveryBefore = await store.getRecovery(recoveryKeyOne);

  await withStoredDatabase(ctx.factory, async (db) => {
    await db.transaction("rw", db.meta, async () => {
      await db.meta.put({
        id: "workspace",
        revision: Number.MAX_SAFE_INTEGER,
      });
    });
  });

  const overflow = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, version),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: version,
          value: profileValue("Ola 2"),
        },
      ],
      recoveries: [
        {
          op: "put",
          key: recoveryKeyTwo,
          owner: groupA,
          expected: "absent",
          value: { text: "nowe" },
        },
      ],
    }),
  );
  assert.ok(overflow instanceof storage.ValidationError);
  assert.match(overflow.message, /revision/i);
  assert.equal(encoderCalls, 1);
  assert.deepEqual(await admin.listPending(), pendingBefore);
  assert.equal(await store.getRevision(), Number.MAX_SAFE_INTEGER);
  assert.deepEqual(await store.read(profileRef(groupA, participantA)), profileBefore);
  assert.deepEqual(await store.read(drawRef(groupA)), drawBefore);
  assert.deepEqual(await store.getRecovery(recoveryKeyOne), recoveryBefore);
  assert.equal(await store.getRecovery(recoveryKeyTwo), undefined);
});
