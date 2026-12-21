import test from "node:test";
import assert from "node:assert/strict";
import { seedGroup } from "../../support/storage/participants.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";
import {
  groupInitChanges,
  groupProfileGuards,
  lifecycleRef,
  membershipRef,
  membershipValue,
  profileRef,
  profileValue,
  scopeRef,
  sessionRef,
  sessionValue,
  uuid,
} from "../../support/records.ts";
import { withStoredDatabase } from "../../support/storage/indexed-db.ts";

const groupA = uuid(1101);
const participantA = uuid(1102);
const guestId = uuid(1104);
const recoveryKey = uuid(1105);

test("rejects malformed stored record versions on reads and commits", async (t) => {
  for (const badVersion of ["absent", "not-a-uuid"]) {
    const ctx = createTestContext(t);
    const storage = ctx.storage;
    const admin = await ctx.open({ kind: "unpaired" });
    const store = admin.store;
    const init = await store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
    });
    const versionOne = commitToken(init);
    await withStoredDatabase(ctx.factory, async (db) => {
      await db.transaction("rw", db.profiles, async () => {
        const row = await db.profiles.get([groupA, participantA]);
        assert.ok(row);
        await db.profiles.put({ ...row, version: badVersion });
      });
    });

    for (const read of [
      () => store.read(profileRef(groupA, participantA)),
      () => store.list({ kind: "profile", groupId: groupA }),
      () => store.observe([profileRef(groupA, participantA)]),
    ]) {
      const error = await rejectionOf(read);
      assert.ok(error instanceof storage.GenerationMismatchError, badVersion);
    }

    const revisionBefore = await store.getRevision();
    const pendingBefore = await admin.listPending();
    const write = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: [
          { target: scopeRef(groupA), expected: versionOne },
          { target: lifecycleRef(groupA), expected: versionOne },
          { target: membershipRef(groupA), expected: versionOne },
        ],
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected: "absent",
            value: profileValue("Nadpisane"),
          },
        ],
      }),
    );
    assert.ok(write instanceof storage.GenerationMismatchError, badVersion);
    assert.equal(await store.getRevision(), revisionBefore);
    assert.deepEqual(await admin.listPending(), pendingBefore);
    const stored = await withStoredDatabase(ctx.factory, (db) =>
      db.profiles.get([groupA, participantA]),
    );
    assert.equal(stored?.version, badVersion);
    assert.equal(stored?.value.displayName, "Ola 1");
  }
});

test("rejects malformed stored recovery versions on reads and commits", async (t) => {
  for (const badVersion of ["absent", "not-a-uuid"]) {
    const ctx = createTestContext(t);
    const storage = ctx.storage;
    const admin = await ctx.open({ kind: "unpaired" });
    const store = admin.store;
    await store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
      recoveries: [
        {
          op: "put",
          key: recoveryKey,
          owner: groupA,
          expected: "absent",
          value: { text: "draft" },
        },
      ],
    });
    await withStoredDatabase(ctx.factory, async (db) => {
      await db.transaction("rw", db.recoveries, async () => {
        const row = await db.recoveries.get(recoveryKey);
        assert.ok(row);
        await db.recoveries.put({ ...row, version: badVersion });
      });
    });

    for (const read of [() => store.getRecovery(recoveryKey), () => store.listRecoveries(groupA)]) {
      const error = await rejectionOf(read);
      assert.ok(error instanceof storage.GenerationMismatchError, badVersion);
    }

    const revisionBefore = await store.getRevision();
    const pendingBefore = await admin.listPending();
    const write = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: [],
        changes: [],
        recoveries: [
          {
            op: "put",
            key: recoveryKey,
            owner: groupA,
            expected: "absent",
            value: { text: "new" },
          },
        ],
      }),
    );
    assert.ok(write instanceof storage.GenerationMismatchError, badVersion);
    assert.equal(await store.getRevision(), revisionBefore);
    assert.deepEqual(await admin.listPending(), pendingBefore);
    const stored = await withStoredDatabase(ctx.factory, (db) => db.recoveries.get(recoveryKey));
    assert.equal(stored?.version, badVersion);
    assert.deepEqual(stored?.value, { text: "draft" });
  }
});

test("verifies continued membership on ordinary member profile edits", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const init = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupA, participantA, "Ola 1"),
  });
  const versionOne = commitToken(init);
  await withStoredDatabase(ctx.factory, async (db) => {
    await db.transaction("rw", db.memberships, async () => {
      await db.memberships.put({
        groupId: groupA,
        value: membershipValue([]),
        version: versionOne,
      });
    });
  });
  const error = await rejectionOf(() =>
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
    }),
  );
  assert.ok(error instanceof storage.ValidationError);
  assert.match(error.message, /requires final membership/i);
  assert.equal(await store.getRevision(), 1);
  const stored = await withStoredDatabase(ctx.factory, (db) =>
    db.profiles.get([groupA, participantA]),
  );
  assert.equal(stored?.value.displayName, "Ola 1");
});

test("verifies continued guest membership on ordinary guest profile edits", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  await seedGroup(store, {
    groupId: groupA,
    members: [{ id: participantA, displayName: "Ola 1", label: 1 }],
    guests: [{ id: guestId, displayName: "Gość", label: 2 }],
  });
  const versionOne = (await store.readGroup(groupA)).session.version;
  await withStoredDatabase(ctx.factory, async (db) => {
    await db.transaction("rw", db.sessions, async () => {
      await db.sessions.put({
        groupId: groupA,
        value: sessionValue([], []),
        version: versionOne,
      });
    });
  });
  const error = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: [
        ...groupProfileGuards(groupA, versionOne),
        { target: sessionRef(groupA), expected: versionOne },
      ],
      changes: [
        {
          op: "put",
          target: profileRef(groupA, guestId),
          expected: versionOne,
          value: profileValue("Gość 2", true, 2),
        },
      ],
    }),
  );
  assert.ok(error instanceof storage.ValidationError);
  assert.match(error.message, /guestIds|guest/i);
  assert.equal(await store.getRevision(), 1);
  const stored = await withStoredDatabase(ctx.factory, (db) => db.profiles.get([groupA, guestId]));
  assert.equal(stored?.value.displayName, "Gość");
});
