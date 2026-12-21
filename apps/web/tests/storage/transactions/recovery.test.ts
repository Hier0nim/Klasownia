import test from "node:test";
import assert from "node:assert/strict";

import {
  bytesToText,
  commitToken,
  createTestContext,
  fixturePendingEncoder,
  rejectionOf,
} from "../../support/storage/store.ts";
import {
  groupInitChanges,
  profileRef,
  profileValue,
  scoreRef,
  scoreValue,
  tournamentInitChanges,
  tournamentScoreGuards,
  uuid,
} from "../../support/records.ts";

const groupA = uuid(1);
const groupB = uuid(2);
const participantA = uuid(3);
const tournamentA = uuid(5);
const matchA = uuid(7);
const matchB = uuid(8);
const workspaceA = uuid(9);
const recoveryKeyOne = uuid(20);

test("restores committed state, recovery, pending bytes and revision after reopen", async (t) => {
  const ctx = createTestContext(t);
  const generation = uuid(43);
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation, encodePending: fixturePendingEncoder },
  );
  const store = admin.store;
  const written = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      ...groupInitChanges(groupA, participantA, "Ola 1"),
      ...tournamentInitChanges(tournamentA, matchA),
    ],
    recoveries: [
      {
        op: "put",
        key: recoveryKeyOne,
        owner: groupA,
        expected: "absent",
        value: { text: "szkic" },
      },
    ],
  });
  assert.equal(written.revision, 1);
  const version = commitToken(written);
  const scoreEdit = await store.transact({
    fence: store.fence,
    guards: tournamentScoreGuards(tournamentA, version),
    changes: [
      {
        op: "put",
        target: scoreRef(tournamentA, matchA),
        expected: version,
        value: scoreValue(4, 2),
      },
    ],
  });
  const scoreVersion = commitToken(scoreEdit);
  assert.equal(scoreEdit.revision, 2);
  const pendingBefore = await admin.listPending();
  assert.equal(pendingBefore.length, 2);
  assert.equal(pendingBefore[0]?.batchId, version);
  assert.equal(pendingBefore[1]?.batchId, scoreVersion);

  const parallelAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation, encodePending: fixturePendingEncoder },
  );
  assert.equal(parallelAdmin.store.fence.generation, store.fence.generation);
  assert.equal(
    (await parallelAdmin.store.read(profileRef(groupA, participantA)))?.value.displayName,
    "Ola 1",
  );
  admin.close();

  const reopened = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceA },
    { generation, encodePending: fixturePendingEncoder },
  );
  assert.equal(reopened.store.fence.generation, generation);
  assert.equal(await reopened.store.getRevision(), 2);
  assert.deepEqual(await reopened.store.read(profileRef(groupA, participantA)), {
    kind: "profile",
    target: profileRef(groupA, participantA),
    value: profileValue("Ola 1"),
    version,
  });
  assert.deepEqual(await reopened.store.read(scoreRef(tournamentA, matchA)), {
    kind: "score",
    target: scoreRef(tournamentA, matchA),
    value: scoreValue(4, 2),
    version: scoreVersion,
  });
  assert.deepEqual(await reopened.store.getRecovery(recoveryKeyOne), {
    key: recoveryKeyOne,
    owner: groupA,
    value: { text: "szkic" },
    version,
  });
  assert.equal((await reopened.listPending()).length, 2);
  assert.equal(
    bytesToText((await reopened.getPending(version))!.bytes),
    bytesToText(pendingBefore[0]!.bytes),
  );
  assert.equal(
    bytesToText((await reopened.getPending(scoreVersion))!.bytes),
    bytesToText(pendingBefore[1]!.bytes),
  );
  assert.equal(await reopened.store.read(scoreRef(tournamentA, matchB)), undefined);
});

test("scopes recovery reads by owner and guards recovery versions", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const keyFirst = uuid(50);
  const keySecond = uuid(51);
  const keyOther = uuid(52);
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
    recoveries: [
      { op: "put", key: keySecond, owner: groupA, expected: "absent", value: { step: 1 } },
      { op: "put", key: keyFirst, owner: groupA, expected: "absent", value: { step: 2 } },
      { op: "put", key: keyOther, owner: groupB, expected: "absent", value: { step: 3 } },
    ],
  });
  assert.deepEqual(
    (await store.listRecoveries(groupA)).map((row) => row.key),
    [keyFirst, keySecond],
  );
  assert.deepEqual(
    (await store.listRecoveries(groupB)).map((row) => row.key),
    [keyOther],
  );
  const firstVersion = (await store.getRecovery(keyFirst))!.version;

  const stale = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [],
      recoveries: [
        {
          op: "put",
          key: keyFirst,
          owner: groupA,
          expected: "absent",
          value: { step: 9 },
        },
      ],
    }),
  );
  assert.ok(stale instanceof storage.RecoveryConflictError);
  assert.equal(stale.issue.key, keyFirst);
  assert.equal(stale.issue.current, firstVersion);
  assert.deepEqual((await store.getRecovery(keyFirst))?.value, { step: 2 });

  const updated = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [],
    recoveries: [
      {
        op: "put",
        key: keyFirst,
        owner: groupA,
        expected: firstVersion,
        value: { step: 3 },
      },
      { op: "remove", key: keySecond, expected: (await store.getRecovery(keySecond))!.version },
    ],
  });
  assert.equal(updated.revision, 2);
  assert.deepEqual(
    (await store.listRecoveries(groupA)).map((row) => row.key),
    [keyFirst],
  );
  assert.deepEqual((await store.getRecovery(keyFirst))?.value, { step: 3 });
  assert.notEqual((await store.getRecovery(keyFirst))?.version, firstVersion);
});
