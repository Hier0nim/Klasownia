import test from "node:test";
import assert from "node:assert/strict";
import type { ProfileRecord } from "../../../src/storage/index.ts";
import { IDBKeyRange } from "fake-indexeddb";
import {
  bytesToText,
  commitToken,
  createTestContext,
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
import {
  replaceStoredMetaGeneration,
  withStoredDatabase,
} from "../../support/storage/indexed-db.ts";

const groupId = uuid(301);
const participantId = uuid(302);
const generationOne = uuid(303);
const generationTwo = uuid(304);
const generationThree = uuid(305);
const workspaceOne = uuid(306);
const workspaceTwo = uuid(307);
const recoveryKey = uuid(308);

function profile(displayName: string): ProfileRecord {
  return profileValue(displayName);
}
test("isolates unpaired and enrolled profiles and rejects cross-profile fences", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const unpairedAdmin = await ctx.open({ kind: "unpaired" }, { generation: generationOne });
  const enrolledOneAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceOne },
    { generation: generationTwo, encodePending: fixturePendingEncoder },
  );
  const enrolledTwoAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceTwo },
    { generation: generationThree, encodePending: fixturePendingEncoder },
  );
  const unpaired = unpairedAdmin.store;
  const enrolledOne = enrolledOneAdmin.store;
  const enrolledTwo = enrolledTwoAdmin.store;

  const unpairedResult = await unpaired.transact({
    fence: unpaired.fence,
    guards: [],
    changes: groupInitChanges(groupId, participantId, "Unpaired Ola"),
    recoveries: [
      {
        op: "put",
        key: recoveryKey,
        owner: groupId,
        expected: "absent",
        value: { text: "unpaired" },
      },
    ],
  });
  const enrolledOneResult = await enrolledOne.transact({
    fence: enrolledOne.fence,
    guards: [],
    changes: groupInitChanges(groupId, participantId, "Enrolled One Ola"),
    recoveries: [
      {
        op: "put",
        key: recoveryKey,
        owner: groupId,
        expected: "absent",
        value: { text: "enrolled-one" },
      },
    ],
  });
  const enrolledTwoResult = await enrolledTwo.transact({
    fence: enrolledTwo.fence,
    guards: [],
    changes: groupInitChanges(groupId, participantId, "Enrolled Two Ola"),
  });

  assert.equal(
    (await unpaired.read(profileRef(groupId, participantId)))?.value.displayName,
    "Unpaired Ola",
  );
  assert.equal(
    (await enrolledOne.read(profileRef(groupId, participantId)))?.value.displayName,
    "Enrolled One Ola",
  );
  assert.equal(
    (await enrolledTwo.read(profileRef(groupId, participantId)))?.value.displayName,
    "Enrolled Two Ola",
  );
  assert.deepEqual(await unpairedAdmin.listPending(), []);
  assert.equal(await unpairedAdmin.getPending(commitToken(unpairedResult)), undefined);

  const enrolledOneVersion = commitToken(enrolledOneResult);
  const enrolledOnePending = await enrolledOneAdmin.listPending();
  const enrolledTwoPending = await enrolledTwoAdmin.listPending();
  assert.equal(enrolledOnePending.length, 1);
  assert.equal(enrolledOnePending[0]?.batchId, enrolledOneVersion);
  assert.ok(
    bytesToText(enrolledOnePending[0]!.bytes).startsWith(
      `fixture:${generationTwo}:${enrolledOneVersion}`,
    ),
  );
  assert.equal(enrolledTwoPending[0]?.batchId, commitToken(enrolledTwoResult));
  assert.equal(await enrolledTwoAdmin.getPending(enrolledOneVersion), undefined);
  assert.deepEqual((await enrolledOne.getRecovery(recoveryKey))?.value, {
    text: "enrolled-one",
  });
  assert.deepEqual((await unpaired.getRecovery(recoveryKey))?.value, {
    text: "unpaired",
  });
  assert.equal(await enrolledTwo.getRecovery(recoveryKey), undefined);

  const observation = await unpaired.observe([profileRef(groupId, participantId)]);
  const crossProfile = await rejectionOf(() =>
    enrolledOne.transact({
      fence: observation.fence,
      guards: groupProfileGuards(groupId, enrolledOneVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupId, participantId),
          expected: observation.guards[0]!.expected,
          value: profile("Nadpisane"),
        },
      ],
    }),
  );
  assert.ok(crossProfile instanceof storage.StoreFenceError);
  assert.equal(
    (await enrolledOne.read(profileRef(groupId, participantId)))?.value.displayName,
    "Enrolled One Ola",
  );

  unpairedAdmin.close();
  const reopenedUnpaired = await ctx.open({ kind: "unpaired" }, { generation: generationOne });
  assert.equal(
    (await reopenedUnpaired.store.read(profileRef(groupId, participantId)))?.value.displayName,
    "Unpaired Ola",
  );
  assert.equal(
    (await enrolledTwo.read(profileRef(groupId, participantId)))?.value.displayName,
    "Enrolled Two Ola",
  );
  assert.deepEqual(await reopenedUnpaired.listPending(), []);

  const crossGenerationFence = await rejectionOf(() =>
    reopenedUnpaired.store.transact({
      fence: enrolledOne.fence,
      guards: [],
      changes: groupInitChanges(groupId, participantId, "Krzyż"),
    }),
  );
  assert.ok(crossGenerationFence instanceof storage.StoreFenceError);
});

test("fences late writes captured before closing or switching a profile", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const unpairedAdmin = await ctx.open({ kind: "unpaired" });
  const unpaired = unpairedAdmin.store;
  const created = await unpaired.transact({
    fence: unpaired.fence,
    guards: [],
    changes: groupInitChanges(groupId, participantId, "Ola 1"),
  });
  const createdVersion = commitToken(created);
  const observation = await unpaired.observe([profileRef(groupId, participantId)]);
  unpairedAdmin.close();

  const lateWrite = await rejectionOf(() =>
    unpaired.transact({
      fence: observation.fence,
      guards: groupProfileGuards(groupId, createdVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupId, participantId),
          expected: createdVersion,
          value: profile("Ola 2"),
        },
      ],
    }),
  );
  assert.ok(lateWrite instanceof storage.StoreClosedError);
  const closedRead = await rejectionOf(() => unpaired.read(profileRef(groupId, participantId)));
  assert.ok(closedRead instanceof storage.StoreClosedError);

  const enrolledAdmin = await ctx.open(
    { kind: "enrolled", workspaceId: workspaceOne },
    { generation: generationTwo, encodePending: fixturePendingEncoder },
  );
  const switchedProfileWrite = await rejectionOf(() =>
    enrolledAdmin.store.transact({
      fence: observation.fence,
      guards: groupProfileGuards(groupId, createdVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupId, participantId),
          expected: "absent",
          value: profile("Ola 2"),
        },
      ],
    }),
  );
  assert.ok(switchedProfileWrite instanceof storage.StoreFenceError);
  assert.equal(await enrolledAdmin.store.read(profileRef(groupId, participantId)), undefined);

  const reopenedAdmin = await ctx.open({ kind: "unpaired" });
  const reopened = reopenedAdmin.store;
  assert.equal((await reopened.read(profileRef(groupId, participantId)))?.version, createdVersion);
  const oldHandleFence = await rejectionOf(() =>
    reopened.transact({
      fence: observation.fence,
      guards: groupProfileGuards(groupId, createdVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupId, participantId),
          expected: createdVersion,
          value: profile("Ola 2"),
        },
      ],
    }),
  );
  assert.ok(oldHandleFence instanceof storage.StoreFenceError);
  assert.equal(
    (await reopened.read(profileRef(groupId, participantId)))?.value.displayName,
    "Ola 1",
  );
});

test("verifies generation in the transaction and rejects mismatched opens", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" }, { generation: generationOne });
  const store = admin.store;
  assert.equal(store.fence.generation, generationOne);
  const created = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(groupId, participantId, "Ola 1"),
  });
  const createdVersion = commitToken(created);

  const wrongOpen = await rejectionOf(() =>
    storage.openClassroomStore(
      { kind: "unpaired" },
      {
        indexedDB: ctx.factory,
        IDBKeyRange,
        generation: generationTwo,
      },
    ),
  );
  assert.ok(wrongOpen instanceof storage.GenerationMismatchError);
  assert.equal((await store.read(profileRef(groupId, participantId)))?.value.displayName, "Ola 1");

  await replaceStoredMetaGeneration(ctx.factory, generationThree);
  const lateTransaction = await rejectionOf(() =>
    store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupId, createdVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupId, participantId),
          expected: createdVersion,
          value: profile("Ola 2"),
        },
      ],
    }),
  );
  assert.ok(lateTransaction instanceof storage.GenerationMismatchError);
  const staleRead = await rejectionOf(() => store.read(profileRef(groupId, participantId)));
  assert.ok(staleRead instanceof storage.GenerationMismatchError);
  const staleObservation = await rejectionOf(() =>
    store.observe([profileRef(groupId, participantId)]),
  );
  assert.ok(staleObservation instanceof storage.GenerationMismatchError);

  const wrongGenerationOpen = await rejectionOf(() =>
    storage.openClassroomStore(
      { kind: "unpaired" },
      {
        indexedDB: ctx.factory,
        IDBKeyRange,
        generation: generationOne,
      },
    ),
  );
  assert.ok(wrongGenerationOpen instanceof storage.GenerationMismatchError);

  const newGenerationAdmin = await ctx.open({ kind: "unpaired" }, { generation: generationThree });
  assert.equal(newGenerationAdmin.store.fence.generation, generationThree);
  assert.equal(await newGenerationAdmin.store.getRevision(), 1);
  assert.equal(
    (await newGenerationAdmin.store.read(profileRef(groupId, participantId)))?.value.displayName,
    "Ola 1",
  );
});

test("rejects forged fence shapes and invalid profiles", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  assert.deepEqual(Object.keys(store.fence), ["generation"]);
  assert.equal(Object.isFrozen(store.fence), true);
  const forgedFence = { generation: store.fence.generation } as unknown as typeof store.fence;
  const forged = await rejectionOf(() =>
    store.transact({
      fence: forgedFence,
      guards: [],
      changes: groupInitChanges(groupId, participantId, "Ola"),
    }),
  );
  assert.ok(forged instanceof storage.StoreFenceError);
  assert.equal(await store.getRevision(), 0);

  const invalidProfile = await rejectionOf(() =>
    storage.openClassroomStore(
      { kind: "enrolled", workspaceId: "" },
      {
        indexedDB: ctx.factory,
        IDBKeyRange,
        encodePending: fixturePendingEncoder,
      },
    ),
  );
  assert.ok(invalidProfile instanceof storage.ValidationError);
});

test("initializes only new databases and fails closed on missing or partial metadata", async (t) => {
  const scenarios = [
    {
      profile: { kind: "unpaired" as const },
      generation: uuid(320),
    },
    {
      profile: { kind: "enrolled" as const, workspaceId: uuid(321) },
      generation: uuid(322),
    },
  ];
  for (const scenario of scenarios) {
    const ctx = createTestContext(t);
    const storage = ctx.storage;
    const groupId = uuid(323);
    const participantId = uuid(324);
    const admin = await ctx.open(scenario.profile, {
      generation: scenario.generation,
      ...(scenario.profile.kind === "enrolled" ? { encodePending: fixturePendingEncoder } : {}),
    });
    assert.equal(admin.store.fence.generation, scenario.generation);
    assert.equal(await admin.store.getRevision(), 0);
    const committed = await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: groupInitChanges(groupId, participantId, "Ola 1"),
    });
    const version = commitToken(committed);
    admin.close();

    await withStoredDatabase(ctx.factory, async (db) => {
      await db.transaction("rw", db.meta, async () => {
        await db.meta.delete("generation");
      });
    });
    const missingGeneration = await rejectionOf(() =>
      ctx.open(scenario.profile, {
        generation: scenario.generation,
        ...(scenario.profile.kind === "enrolled" ? { encodePending: fixturePendingEncoder } : {}),
      }),
    );
    assert.ok(missingGeneration instanceof storage.GenerationMismatchError);
    const afterMissingGeneration = await withStoredDatabase(ctx.factory, async (db) => ({
      profile: await db.profiles.get([groupId, participantId]),
      generation: await db.meta.get("generation"),
      workspace: await db.meta.get("workspace"),
    }));
    assert.equal(afterMissingGeneration.profile?.value.displayName, "Ola 1");
    assert.equal(afterMissingGeneration.profile?.version, version);
    assert.equal(afterMissingGeneration.generation, undefined);
    assert.deepEqual(afterMissingGeneration.workspace, {
      id: "workspace",
      revision: 1,
    });

    await withStoredDatabase(ctx.factory, async (db) => {
      await db.transaction("rw", db.meta, async () => {
        await db.meta.put({ id: "generation", generation: scenario.generation });
        await db.meta.delete("workspace");
      });
    });
    const missingWorkspace = await rejectionOf(() =>
      ctx.open(scenario.profile, {
        generation: scenario.generation,
        ...(scenario.profile.kind === "enrolled" ? { encodePending: fixturePendingEncoder } : {}),
      }),
    );
    assert.ok(missingWorkspace instanceof storage.GenerationMismatchError);
    const afterMissingWorkspace = await withStoredDatabase(ctx.factory, async (db) => ({
      profile: await db.profiles.get([groupId, participantId]),
      generation: await db.meta.get("generation"),
      workspace: await db.meta.get("workspace"),
    }));
    assert.equal(afterMissingWorkspace.profile?.value.displayName, "Ola 1");
    assert.equal(afterMissingWorkspace.profile?.version, version);
    assert.deepEqual(afterMissingWorkspace.generation, {
      id: "generation",
      generation: scenario.generation,
    });
    assert.equal(afterMissingWorkspace.workspace, undefined);

    await withStoredDatabase(ctx.factory, async (db) => {
      await db.transaction("rw", db.meta, async () => {
        await db.meta.delete("generation");
      });
    });
    const missingBoth = await rejectionOf(() =>
      ctx.open(scenario.profile, {
        generation: scenario.generation,
        ...(scenario.profile.kind === "enrolled" ? { encodePending: fixturePendingEncoder } : {}),
      }),
    );
    assert.ok(missingBoth instanceof storage.GenerationMismatchError);
    const afterMissingBoth = await withStoredDatabase(ctx.factory, async (db) => ({
      profile: await db.profiles.get([groupId, participantId]),
      generation: await db.meta.get("generation"),
      workspace: await db.meta.get("workspace"),
    }));
    assert.equal(afterMissingBoth.profile?.value.displayName, "Ola 1");
    assert.equal(afterMissingBoth.profile?.version, version);
    assert.equal(afterMissingBoth.generation, undefined);
    assert.equal(afterMissingBoth.workspace, undefined);
  }
});
