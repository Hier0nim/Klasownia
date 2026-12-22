import test from "node:test";
import assert from "node:assert/strict";

import {
  commitToken,
  createTestContext,
  type TestContext,
  fixturePendingEncoder,
  rejectionOf,
} from "../../support/storage/store.ts";
import {
  groupInitChanges,
  groupProfileGuards,
  profileRef,
  profileValue,
  uuid,
} from "../../support/records.ts";

async function openEnrolled(ctx: TestContext, newId?: () => string) {
  let calls = 0;
  const admin = await ctx.open(
    { kind: "enrolled", workspaceId: "00000000-0000-4000-8000-000000000999" },
    {
      generation: "00000000-0000-4000-8000-000000000998",
      newId,
      encodePending(input) {
        calls++;
        return fixturePendingEncoder(input);
      },
    },
  );
  return {
    admin,
    encoderCalls: () => calls,
    pendingCount: async () => (await admin.listPending()).length,
  };
}

const groupA = uuid(901);
const participantA = uuid(911);

test("a stale edit from another handle can be retried after reading the current profile", async (t) => {
  const ctx = createTestContext(t);
  const first = (await ctx.open()).store;
  const second = (await ctx.open()).store;
  const version = commitToken(
    await first.transact({
      fence: first.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola"),
    }),
  );
  const target = profileRef(groupA, participantA);
  const edit = (store: typeof first, expected: string, name: string) =>
    store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, version),
      changes: [{ op: "put", target, expected, value: profileValue(name) }],
    });
  const baseline = await second.read(target);
  assert.ok(baseline);
  await edit(first, version, "Aleksandra");
  await assert.rejects(edit(second, baseline.version, "Ala"), ctx.storage.GuardConflictError);
  const current = await second.read(target);
  assert.ok(current);
  assert.equal(current.value.displayName, "Aleksandra");
  await edit(second, current.version, "Ala");
  assert.equal((await first.read(target))?.value.displayName, "Ala");
});

test(`prevents committed batch UUID reuse across A-B-A sequences`, async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const idA = uuid(961);
  const idB = uuid(962);
  const idC = uuid(963);
  const queue = [idA, idB, idA, idC];
  const opened = await openEnrolled(ctx, () => {
    const next = queue.shift();
    if (!next) {
      throw new Error("Deterministic batch ID queue exhausted.");
    }
    return next;
  });
  const admin = opened.admin;
  const store = admin.store;
  const init = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
  });
  assert.equal(commitToken(init), idA);
  assert.equal(init.revision, 1);

  const second = await store.transact({
    fence: store.fence,
    guards: groupProfileGuards(groupA, idA),
    changes: [
      {
        op: "put",
        target: profileRef(groupA, participantA),
        expected: idA,
        value: profileValue("Ola 2"),
      },
    ],
  });
  assert.equal(commitToken(second), idB);
  assert.equal(second.revision, 2);

  const aba = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, idA),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: idB,
          value: profileValue("Ola 3"),
        },
      ],
    }),
  );
  assert.ok(aba instanceof storage.PendingBatchConflictError);
  assert.equal(aba.batchId, idA);
  assert.equal(await store.getRevision(), 2);
  assert.equal((await store.read(profileRef(groupA, participantA)))?.value.displayName, "Ola 2");
  assert.equal(opened.encoderCalls(), 2);
  assert.equal(await opened.pendingCount(), 2);

  const fourth = await store.transact({
    fence: store.fence,
    guards: groupProfileGuards(groupA, idA),
    changes: [
      {
        op: "put",
        target: profileRef(groupA, participantA),
        expected: idB,
        value: profileValue("Ola 4"),
      },
    ],
  });
  assert.equal(commitToken(fourth), idC);
  assert.equal(fourth.revision, 3);

  const reopened = await openEnrolled(ctx, () => idA);
  const lateReuse = await rejectionOf(() =>
    reopened.admin.store.transact({
      fence: reopened.admin.store.fence,
      guards: groupProfileGuards(groupA, idA),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: idC,
          value: profileValue("Ola 5"),
        },
      ],
    }),
  );
  assert.ok(lateReuse instanceof storage.PendingBatchConflictError);
  assert.equal(lateReuse.batchId, idA);
  assert.equal(await reopened.admin.store.getRevision(), 3);
  assert.equal(
    (await reopened.admin.store.read(profileRef(groupA, participantA)))?.value.displayName,
    "Ola 4",
  );
  assert.equal(reopened.encoderCalls(), 0);
});
