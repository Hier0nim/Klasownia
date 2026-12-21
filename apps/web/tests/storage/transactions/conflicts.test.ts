import test from "node:test";
import assert from "node:assert/strict";
import type { StoredRecordFor } from "../../../src/storage/index.ts";
import {
  assertPendingEncodeInputShape,
  commitToken,
  createTestContext,
  encodeBytes,
  fixturePendingEncoder,
  rejectionOf,
} from "../../support/storage/store.ts";
import { collectSubscription } from "../../support/storage/subscriptions.ts";
import {
  divisionRef,
  drawRef,
  emptyDraw,
  groupInitChanges,
  groupProfileGuards,
  lifecycleRef,
  membershipValue,
  membershipRef,
  orderRef,
  orderValue,
  profileRef,
  profileValue,
  scopeRef,
  scoreRef,
  scoreValue,
  sessionRef,
  tournamentInitChanges,
  uuid,
} from "../../support/records.ts";

const groupA = uuid(1);
const participantA = uuid(3);
const tournamentA = uuid(5);
const matchA = uuid(7);
const workspaceA = uuid(9);
const workspaceB = uuid(10);
const recoveryKeyOne = uuid(20);

test("rejects empty no-effect transactions without encoding or changing state", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const unpairedAdmin = await ctx.open({ kind: "unpaired" });
  const unpairedEmpty = await rejectionOf(() =>
    unpairedAdmin.store.transact({
      fence: unpairedAdmin.store.fence,
      guards: [],
      changes: [],
    }),
  );
  assert.ok(unpairedEmpty instanceof storage.ValidationError);
  assert.equal(await unpairedAdmin.store.getRevision(), 0);

  let encoderCalls = 0;
  const enrolledAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    {
      generation: uuid(64),
      encodePending: (input) => {
        encoderCalls += 1;
        assertPendingEncodeInputShape(input);
        return encodeBytes("unused");
      },
    },
  );
  const observation = await enrolledAdmin.store.observe([profileRef(groupA, participantA)]);
  const guardsOnly = await rejectionOf(() =>
    enrolledAdmin.store.transact({
      fence: observation.fence,
      guards: observation.guards,
      changes: [],
    }),
  );
  assert.ok(guardsOnly instanceof storage.ValidationError);
  const emptyRecoveries = await rejectionOf(() =>
    enrolledAdmin.store.transact({
      fence: enrolledAdmin.store.fence,
      guards: [],
      changes: [],
      recoveries: [],
    }),
  );
  assert.ok(emptyRecoveries instanceof storage.ValidationError);
  assert.equal(encoderCalls, 0);
  assert.equal(await enrolledAdmin.store.getRevision(), 0);
  assert.deepEqual(await enrolledAdmin.listPending(), []);
  assert.equal(await enrolledAdmin.store.read(profileRef(groupA, participantA)), undefined);
});

test("rejects non-canonical UUIDs and disallows the generation UUID as a batch ID", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" }, { generation: uuid(33) });
  const store = admin.store;

  const badGroup = await rejectionOf(() =>
    store.read({
      kind: "profile",
      groupId: "AAAAAAAA-0000-4000-8000-000000000001",
      participantId: participantA,
    }),
  );
  assert.ok(badGroup instanceof storage.ValidationError);
  assert.equal(badGroup.code, "validation");

  const deletedExpected = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target: drawRef(groupA), expected: "deleted", value: emptyDraw() }],
    }),
  );
  assert.ok(deletedExpected instanceof storage.ValidationError);

  const badVersion = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target: drawRef(groupA), expected: "not-a-uuid", value: emptyDraw() }],
    }),
  );
  assert.ok(badVersion instanceof storage.ValidationError);

  const badRecoveryKey = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [],
      recoveries: [
        { op: "put", key: "draft", owner: groupA, expected: "absent", value: { text: "x" } },
      ],
    }),
  );
  assert.ok(badRecoveryKey instanceof storage.ValidationError);

  const badGeneration = await rejectionOf(() =>
    ctx.open({ kind: "unpaired" }, { generation: "not-a-uuid" }),
  );
  assert.ok(badGeneration instanceof storage.ValidationError);

  const badWorkspace = await rejectionOf(() =>
    ctx.open(
      { kind: "enrolled", workspaceId: "workspace" },
      { encodePending: fixturePendingEncoder },
    ),
  );
  assert.ok(badWorkspace instanceof storage.ValidationError);

  const badNewIdAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation: uuid(34), encodePending: fixturePendingEncoder, newId: () => "batch" },
  );
  const badNewId = await rejectionOf(() =>
    badNewIdAdmin.store.transact({
      fence: badNewIdAdmin.store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola"),
    }),
  );
  assert.ok(badNewId instanceof storage.ValidationError);
  assert.equal(await badNewIdAdmin.store.getRevision(), 0);
  assert.deepEqual(await badNewIdAdmin.listPending(), []);

  const generationAsBatch = uuid(35);
  const reservedAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceB },
    {
      generation: generationAsBatch,
      encodePending: fixturePendingEncoder,
      newId: () => generationAsBatch,
    },
  );
  const reservedError = await rejectionOf(() =>
    reservedAdmin.store.transact({
      fence: reservedAdmin.store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola"),
    }),
  );
  assert.ok(reservedError instanceof storage.ValidationError);
  assert.match(reservedError.message, /generation/i);
  assert.equal(await reservedAdmin.store.getRevision(), 0);
  assert.deepEqual(await reservedAdmin.listPending(), []);
});

test("rejects stale observation guards, stale write versions and all tombstoned writes", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const first = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
  });
  const versionOne = commitToken(first);
  const observation = await store.observe([profileRef(groupA, participantA)]);
  assert.deepEqual(observation.guards, [
    { target: profileRef(groupA, participantA), expected: versionOne },
  ]);

  const second = await store.transact({
    fence: observation.fence,
    guards: groupProfileGuards(groupA, versionOne),
    changes: [
      {
        op: "put",
        target: profileRef(groupA, participantA),
        expected: versionOne,
        value: profileValue("Ola 2"),
      },
    ],
  });
  const versionTwo = commitToken(second);
  assert.notEqual(versionTwo, versionOne);
  assert.equal(await store.getRevision(), 2);

  const draft = { text: "nie zapisuj" };
  const conflict = await rejectionOf(() =>
    store.transact({
      fence: observation.fence,
      guards: [...observation.guards, { target: scopeRef(groupA), expected: versionOne }],
      changes: [
        {
          op: "put",
          target: {
            kind: "lifecycle",
            groupId: groupA,
          },
          expected: versionOne,
          value: { state: "archived" },
        },
      ],
      recoveries: [
        {
          op: "put",
          key: recoveryKeyOne,
          owner: groupA,
          expected: "absent",
          value: draft,
        },
      ],
    }),
  );
  assert.ok(conflict instanceof storage.GuardConflictError);
  assert.deepEqual(conflict.issues, [
    { target: profileRef(groupA, participantA), expected: versionOne, current: versionTwo },
  ]);

  const staleWrite = await rejectionOf(() =>
    store.transact({
      fence: observation.fence,
      guards: groupProfileGuards(groupA, versionOne),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: versionOne,
          value: profileValue("Ola 3"),
        },
      ],
    }),
  );
  assert.ok(staleWrite instanceof storage.GuardConflictError);
  assert.deepEqual(staleWrite.issues, [
    { target: profileRef(groupA, participantA), expected: versionOne, current: versionTwo },
  ]);

  assert.equal(await store.getRevision(), 2);
  assert.equal((await store.read(profileRef(groupA, participantA)))?.value.displayName, "Ola 2");
  assert.equal(await store.getRecovery(recoveryKeyOne), undefined);
  assert.deepEqual(draft, { text: "nie zapisuj" });

  const removal = await store.transact({
    fence: store.fence,
    guards: [
      { target: scopeRef(groupA), expected: versionOne },
      { target: lifecycleRef(groupA), expected: versionOne },
      { target: sessionRef(groupA), expected: versionOne },
      { target: drawRef(groupA), expected: versionOne },
      { target: divisionRef(groupA), expected: versionOne },
    ],
    changes: [
      {
        op: "put",
        target: membershipRef(groupA),
        expected: versionOne,
        value: membershipValue([]),
      },
      {
        op: "put",
        target: orderRef(groupA),
        expected: versionOne,
        value: orderValue([]),
      },
      {
        op: "remove",
        target: profileRef(groupA, participantA),
        expected: versionTwo,
      },
    ],
  });
  const deletionVersion = commitToken(removal);
  assert.equal(await store.read(profileRef(groupA, participantA)), undefined);
  assert.deepEqual((await store.read(membershipRef(groupA)))?.value, membershipValue([]));
  assert.deepEqual((await store.read(orderRef(groupA)))?.value, orderValue([]));
  assert.equal(removal.revision, 3);
  const postRemovalGuards = [
    { target: scopeRef(groupA), expected: versionOne },
    { target: lifecycleRef(groupA), expected: versionOne },
    { target: membershipRef(groupA), expected: deletionVersion },
  ];

  for (const expected of ["deleted", deletionVersion, "absent"]) {
    const resurrect = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: postRemovalGuards,
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected,
            value: profileValue("Ola 4"),
          },
        ],
      }),
    );
    if (expected === "deleted") {
      assert.ok(resurrect instanceof storage.ValidationError);
    } else {
      assert.ok(resurrect instanceof storage.GuardConflictError);
      assert.deepEqual(resurrect.issues, [
        { target: profileRef(groupA, participantA), expected, current: "deleted" },
      ]);
    }
  }

  const guardedTombstone = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [
        { target: profileRef(groupA, participantA), expected: deletionVersion },
        { target: scopeRef(groupA), expected: versionOne },
      ],
      changes: [
        {
          op: "put",
          target: { kind: "lifecycle", groupId: groupA },
          expected: versionOne,
          value: { state: "archived" },
        },
      ],
    }),
  );
  assert.ok(guardedTombstone instanceof storage.GuardConflictError);
  assert.deepEqual(guardedTombstone.issues, [
    {
      target: profileRef(groupA, participantA),
      expected: deletionVersion,
      current: "deleted",
    },
  ]);
  assert.equal(await store.read(profileRef(groupA, participantA)), undefined);
  assert.deepEqual((await store.read({ kind: "lifecycle", groupId: groupA }))?.value, {
    state: "active",
  });
  assert.equal(await store.getRevision(), 3);

  const retry = await store.transact({
    fence: observation.fence,
    guards: [{ target: scopeRef(groupA), expected: versionOne }],
    changes: [
      {
        op: "put",
        target: { kind: "lifecycle", groupId: groupA },
        expected: versionOne,
        value: { state: "archived" },
      },
    ],
  });
  assert.equal(retry.revision, 4);
  assert.deepEqual((await store.read({ kind: "lifecycle", groupId: groupA }))?.value, {
    state: "archived",
  });
});

test("commits concurrent independent owner edits without losing either change", async (t) => {
  const ctx = createTestContext(t);
  const firstAdmin = await ctx.open({ kind: "unpaired" });
  const secondAdmin = await ctx.open({ kind: "unpaired" });
  const [groupResult, tournamentResult] = await Promise.all([
    firstAdmin.store.transact({
      fence: firstAdmin.store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
    }),
    secondAdmin.store.transact({
      fence: secondAdmin.store.fence,
      guards: [],
      changes: tournamentInitChanges(tournamentA, matchA),
    }),
  ]);

  assert.equal(new Set([groupResult.revision, tournamentResult.revision]).size, 2);
  assert.equal(await firstAdmin.store.getRevision(), 2);
  assert.equal(await secondAdmin.store.getRevision(), 2);
  assert.equal(
    (await secondAdmin.store.read(profileRef(groupA, participantA)))?.value.displayName,
    "Ola 1",
  );
  assert.deepEqual(
    (await firstAdmin.store.read(scoreRef(tournamentA, matchA)))?.value,
    scoreValue(0, 0),
  );
});

test("performs unpaired store operations without calling network APIs", async (t) => {
  const ctx = createTestContext(t);
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("Network must not be used by the local store.");
  }) as typeof fetch;
  try {
    const admin = await ctx.open({ kind: "unpaired" });
    const store = admin.store;
    const events = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
      store.subscribe({ kind: "profile", groupId: groupA }, listener, options),
    );
    try {
      const committed = await store.transact({
        fence: store.fence,
        guards: [],
        changes: groupInitChanges(groupA, participantA, "Ola 1"),
      });
      assert.equal(committed.revision, 1);
      assert.equal(
        (await store.read(profileRef(groupA, participantA)))?.value.displayName,
        "Ola 1",
      );
      assert.equal(await store.getRevision(), 1);
      assert.equal(fetchCalls, 0);
      assert.deepEqual(await admin.listPending(), []);
      await events.waitFor((records) => records.length === 1);
      assert.equal(events.values.length, 1);
    } finally {
      events.cleanup();
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
