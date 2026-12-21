import test from "node:test";
import assert from "node:assert/strict";
import type {
  GroupDirectoryEntry,
  GroupSnapshot,
  StoredRecordFor,
  StoredRecovery,
} from "../../../src/storage/index.ts";
import { collectSubscription } from "../../support/storage/subscriptions.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";
import {
  drawRef,
  drawValue,
  emptyDraw,
  groupDrawGuards,
  groupInitChanges,
  groupProfileGuards,
  lifecycleRef,
  nameRef,
  occupancyRef,
  occupancyValue,
  playRef,
  playValue,
  profileRef,
  profileValue,
  scheduleRef,
  scheduleValue,
  scopeRef,
  scoreRef,
  scoreValue,
  tournamentInitChanges,
  tournamentScoreGuards,
  uuid,
} from "../../support/records.ts";
import { installIdbSpy, replaceStoredMetaGeneration } from "../../support/storage/indexed-db.ts";

const groupA = uuid(201);
const groupB = uuid(202);
const participantA = uuid(203);
const participantB = uuid(204);
const tournamentA = uuid(205);
const tournamentB = uuid(206);
const matchA = uuid(207);
const matchB = uuid(208);
const recoveryKeyA = uuid(209);
const recoveryKeyB = uuid(210);

function pupil(displayName: string): ReturnType<typeof profileValue> {
  return profileValue(displayName);
}

function draw(winnerId: string | null): ReturnType<typeof drawValue> {
  return drawValue(winnerId);
}

function score(home: number, away: number): ReturnType<typeof scoreValue> {
  return scoreValue(home, away);
}

async function drainEventLoop(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("one indexed read and one live snapshot cover the selected group without unrelated rows", async (t) => {
  const ctx = createTestContext(t);
  const reader = (await ctx.open()).store;
  const writer = (await ctx.open()).store;
  const initial = await writer.transact({
    fence: writer.fence,
    guards: [],
    changes: [
      ...groupInitChanges(groupA, participantA, "Ola"),
      ...groupInitChanges(groupB, participantB, "Jan"),
    ],
  });
  const spy = installIdbSpy();
  try {
    const group = await reader.readGroup(groupA);
    assert.equal(group.profiles.size, 1);
    assert.equal(group.profiles.get(participantA)?.value.displayName, "Ola");
    assert.equal(new Set(spy.calls.map((call) => call.transaction)).size, 1);
    const profiles = spy.calls.filter((call) => call.store === "profiles");
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0]?.index, "groupId");
    assert.deepEqual(profiles[0]?.range, { lower: groupA, upper: groupA });
    assert.ok(spy.calls.every((call) => call.key !== groupB));
  } finally {
    spy.restore();
  }
  const events = collectSubscription<GroupSnapshot | null>((listener, options) =>
    reader.subscribeGroup(groupA, listener, options),
  );
  try {
    const first = await events.waitFor(() => true);
    assert.ok(first);
    for (const [groupId, person] of [
      [groupB, participantB],
      [groupA, participantA],
    ] as const) {
      await writer.transact({
        fence: writer.fence,
        guards: groupProfileGuards(groupId, commitToken(initial)),
        changes: [
          {
            op: "put",
            target: profileRef(groupId, person),
            expected: commitToken(initial),
            value: pupil("Zmiana"),
          },
        ],
      });
    }
    const next = await events.waitFor((_, index) => index === 1);
    assert.equal(next?.profiles.get(participantA)?.value.displayName, "Zmiana");
    assert.deepEqual(next?.guards, (await reader.readGroup(groupA)).guards);
    assert.equal(first.profiles.get(participantA)?.value.displayName, "Ola");
  } finally {
    events.cleanup();
  }
});

test("notifies scoped subscribers after commit, suppresses unrelated owners and never notifies rollbacks", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const pupilEvents = collectSubscription<readonly StoredRecordFor<"profile">[]>(
    (listener, options) => store.subscribe({ kind: "profile", groupId: groupA }, listener, options),
  );
  const otherPupilEvents = collectSubscription<readonly StoredRecordFor<"profile">[]>(
    (listener, options) => store.subscribe({ kind: "profile", groupId: groupB }, listener, options),
  );
  const drawEvents = collectSubscription<readonly StoredRecordFor<"draw">[]>((listener, options) =>
    store.subscribe({ kind: "draw", groupId: groupA }, listener, options),
  );
  try {
    await pupilEvents.waitFor((records) => records.length === 0);
    await otherPupilEvents.waitFor((records) => records.length === 0);
    await drawEvents.waitFor((records) => records.length === 0);

    const first = await store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
    });
    const firstVersion = commitToken(first);
    const firstSnapshot = await pupilEvents.waitFor((_records, index) => index === 1);
    assert.deepEqual(firstSnapshot, [
      {
        kind: "profile",
        target: profileRef(groupA, participantA),
        value: pupil("Ola 1"),
        version: firstVersion,
      },
    ]);
    const firstDraw = await drawEvents.waitFor((_rows, index) => index === 1);
    assert.deepEqual(firstDraw[0]?.value, emptyDraw());
    assert.equal(firstDraw[0]?.version, firstVersion);
    assert.equal(drawEvents.values.length, 2);
    assert.equal(otherPupilEvents.values.length, 1);

    const unrelated = await store.transact({
      fence: store.fence,
      guards: [],
      changes: groupInitChanges(groupB, participantB, "Kasia 1"),
    });
    const otherSnapshot = await otherPupilEvents.waitFor((_records, index) => index === 1);
    assert.equal(otherSnapshot[0]?.version, commitToken(unrelated));
    assert.equal(pupilEvents.values.length, 2);

    const second = await store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, firstVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: firstVersion,
          value: pupil("Ola 2"),
        },
      ],
    });
    const secondVersion = commitToken(second);
    const secondSnapshot = await pupilEvents.waitFor((_records, index) => index === 2);
    assert.equal(secondSnapshot[0]?.value.displayName, "Ola 2");
    assert.equal(drawEvents.values.length, 2);

    const failed = await rejectionOf(() =>
      store.transact({
        fence: store.fence,
        guards: groupProfileGuards(groupA, firstVersion),
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected: firstVersion,
            value: pupil("Nie zapisuj"),
          },
        ],
      }),
    );
    assert.ok(failed instanceof storage.GuardConflictError);

    const third = await store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, firstVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: secondVersion,
          value: pupil("Ola 3"),
        },
      ],
    });
    const thirdSnapshot = await pupilEvents.waitFor((_records, index) => index === 3);
    assert.equal(thirdSnapshot[0]?.value.displayName, "Ola 3");
    assert.equal(thirdSnapshot[0]?.version, commitToken(third));
    assert.deepEqual(
      pupilEvents.values.map((records) => records.map((row) => row.value.displayName)),
      [[], ["Ola 1"], ["Ola 2"], ["Ola 3"]],
    );
    assert.equal(drawEvents.values.length, 2);

    await store.transact({
      fence: store.fence,
      guards: groupDrawGuards(groupA, firstVersion),
      changes: [
        {
          op: "put",
          target: drawRef(groupA),
          expected: firstVersion,
          value: draw(participantA),
        },
      ],
    });
    const drawSnapshot = await drawEvents.waitFor((_rows, index) => index === 2);
    assert.deepEqual(drawSnapshot[0]?.value, draw(participantA));
  } finally {
    pupilEvents.cleanup();
    otherPupilEvents.cleanup();
    drawEvents.cleanup();
  }
});

test("delivers scoped score and recovery subscriptions without cross-owner leaks", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const scoresA = collectSubscription<readonly StoredRecordFor<"score">[]>((listener, options) =>
    store.subscribe({ kind: "score", tournamentId: tournamentA }, listener, options),
  );
  const scoresB = collectSubscription<readonly StoredRecordFor<"score">[]>((listener, options) =>
    store.subscribe({ kind: "score", tournamentId: tournamentB }, listener, options),
  );
  const recoveriesA = collectSubscription<readonly StoredRecovery[]>((listener, options) =>
    store.subscribeRecoveries(groupA, listener, options),
  );
  const recoveriesB = collectSubscription<readonly StoredRecovery[]>((listener, options) =>
    store.subscribeRecoveries(groupB, listener, options),
  );
  try {
    await scoresA.waitFor((rows) => rows.length === 0);
    await scoresB.waitFor((rows) => rows.length === 0);
    await recoveriesA.waitFor((rows) => rows.length === 0);
    await recoveriesB.waitFor((rows) => rows.length === 0);

    const committed = await store.transact({
      fence: store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: playRef(tournamentA),
          expected: "absent",
          value: playValue("open"),
        },
        {
          op: "put",
          target: scheduleRef(tournamentA),
          expected: "absent",
          value: scheduleValue([matchA, matchB]),
        },
        {
          op: "put",
          target: occupancyRef(tournamentA),
          expected: "absent",
          value: occupancyValue([0, 1]),
        },
        {
          op: "put",
          target: scoreRef(tournamentA, matchA),
          expected: "absent",
          value: score(0, 0),
        },
        {
          op: "put",
          target: scoreRef(tournamentA, matchB),
          expected: "absent",
          value: score(0, 0),
        },
        ...tournamentInitChanges(tournamentB, matchB),
      ],
      recoveries: [
        { op: "put", key: recoveryKeyA, owner: groupA, expected: "absent", value: { text: "A" } },
        { op: "put", key: recoveryKeyB, owner: groupB, expected: "absent", value: { text: "B" } },
      ],
    });
    const version = commitToken(committed);
    const aScores = await scoresA.waitFor((_rows, index) => index === 1);
    const bScores = await scoresB.waitFor((_rows, index) => index === 1);
    const aRecoveries = await recoveriesA.waitFor((_rows, index) => index === 1);
    const bRecoveries = await recoveriesB.waitFor((_rows, index) => index === 1);
    assert.deepEqual(aScores, [
      {
        kind: "score",
        target: scoreRef(tournamentA, matchA),
        value: score(0, 0),
        version,
      },
      {
        kind: "score",
        target: scoreRef(tournamentA, matchB),
        value: score(0, 0),
        version,
      },
    ]);
    assert.deepEqual(bScores, [
      {
        kind: "score",
        target: scoreRef(tournamentB, matchB),
        value: score(0, 0),
        version,
      },
    ]);
    assert.deepEqual(
      aRecoveries.map((row) => row.key),
      [recoveryKeyA],
    );
    assert.deepEqual(
      bRecoveries.map((row) => row.key),
      [recoveryKeyB],
    );

    const populatedA = await store.transact({
      fence: store.fence,
      guards: tournamentScoreGuards(tournamentA, version),
      changes: [
        {
          op: "put",
          target: scoreRef(tournamentA, matchA),
          expected: version,
          value: score(4, 2),
        },
      ],
    });
    const populatedVersion = populatedA.changes[0]!.token;
    const aPopulated = await scoresA.waitFor((_rows, index) => index === 2);
    assert.deepEqual(aPopulated[0]?.value, score(4, 2));
    assert.equal(aPopulated[0]?.version, populatedVersion);

    const firstScoreVersion = (await store.read(scoreRef(tournamentA, matchB)))!.version;
    await store.transact({
      fence: store.fence,
      guards: tournamentScoreGuards(tournamentA, version),
      changes: [
        {
          op: "put",
          target: scoreRef(tournamentA, matchB),
          expected: firstScoreVersion,
          value: score(2, 1),
        },
      ],
    });
    const aUpdated = await scoresA.waitFor((_rows, index) => index === 3);
    assert.deepEqual(
      aUpdated.map((row) => row.target.matchId),
      [matchA, matchB],
    );
    assert.deepEqual(aUpdated[1]?.value, score(2, 1));
    assert.equal(scoresB.values.length, 2);
    assert.equal(recoveriesA.values.length, 2);
    assert.ok(firstScoreVersion.length > 0);
  } finally {
    scoresA.cleanup();
    scoresB.cleanup();
    recoveriesA.cleanup();
    recoveriesB.cleanup();
  }
});

test("observes changes across two store handles and stops delivering after cleanup", async (t) => {
  const ctx = createTestContext(t);
  const adminA = await ctx.open({ kind: "unpaired" });
  const adminB = await ctx.open({ kind: "unpaired" });
  const storeA = adminA.store;
  const storeB = adminB.store;
  const eventsA = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
    storeA.subscribe({ kind: "profile", groupId: groupA }, listener, options),
  );
  const eventsB = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
    storeB.subscribe({ kind: "profile", groupId: groupA }, listener, options),
  );
  try {
    await eventsA.waitFor((rows) => rows.length === 0);
    await eventsB.waitFor((rows) => rows.length === 0);

    const first = await storeB.transact({
      fence: storeB.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
    });
    const firstVersion = commitToken(first);
    const seen = await eventsA.waitFor((_rows, index) => index === 1);
    assert.equal(seen[0]?.version, firstVersion);
    await eventsB.waitFor((_rows, index) => index === 1);

    eventsA.cleanup();
    const second = await storeB.transact({
      fence: storeB.fence,
      guards: groupProfileGuards(groupA, firstVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: firstVersion,
          value: pupil("Ola 2"),
        },
      ],
    });
    await eventsB.waitFor((_rows, index) => index === 2);
    const third = await storeB.transact({
      fence: storeB.fence,
      guards: groupProfileGuards(groupA, firstVersion),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA),
          expected: commitToken(second),
          value: pupil("Ola 3"),
        },
      ],
    });
    await eventsB.waitFor((_rows, index) => index === 3);
    await drainEventLoop();
    assert.equal(third.revision, 3);
    assert.deepEqual(
      eventsA.values.map((rows) => rows.map((row) => row.value.displayName)),
      [[], ["Ola 1"]],
    );
  } finally {
    eventsA.cleanup();
    eventsB.cleanup();
  }
});

test("directory subscriptions observe name, archive and create across handles using metadata tables only", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const writerAdmin = await ctx.open({ kind: "unpaired" });
    const readerAdmin = await ctx.open({ kind: "unpaired" });
    const writer = writerAdmin.store;
    const reader = readerAdmin.store;
    const directory = collectSubscription<readonly GroupDirectoryEntry[]>((listener, options) =>
      reader.subscribeDirectory(listener, options),
    );
    const stores = (calls: readonly { readonly store: string }[]): string[] =>
      [...new Set(calls.map((call) => call.store))].sort();
    try {
      await directory.waitFor((entries) => entries.length === 0);
      spy.clear();
      assert.deepEqual(await reader.listDirectory(), []);
      assert.deepEqual(stores(spy.calls), ["lifecycles", "meta", "names", "scopes"]);

      const created = await writer.transact({
        fence: writer.fence,
        guards: [],
        changes: groupInitChanges(groupA, participantA, "Ola 1"),
      });
      const createdVersion = commitToken(created);
      assert.deepEqual(await directory.waitFor((_entries, index) => index === 1), [
        {
          groupId: groupA,
          scope: "named",
          tool: "losik",
          name: "Lista",
          state: "active",
        },
      ]);

      spy.clear();
      const renamed = await writer.transact({
        fence: writer.fence,
        guards: [
          { target: scopeRef(groupA), expected: createdVersion },
          { target: lifecycleRef(groupA), expected: createdVersion },
        ],
        changes: [
          {
            op: "put",
            target: nameRef(groupA),
            expected: createdVersion,
            value: { name: "7B" },
          },
        ],
      });
      assert.deepEqual(await directory.waitFor((_entries, index) => index === 2), [
        {
          groupId: groupA,
          scope: "named",
          tool: "losik",
          name: "7B",
          state: "active",
        },
      ]);
      assert.deepEqual(stores(spy.calls), ["batches", "lifecycles", "meta", "names", "scopes"]);

      await writer.transact({
        fence: writer.fence,
        guards: groupProfileGuards(groupA, createdVersion),
        changes: [
          {
            op: "put",
            target: profileRef(groupA, participantA),
            expected: createdVersion,
            value: pupil("Ola 2"),
          },
        ],
      });
      await drainEventLoop();
      assert.equal(directory.values.length, 3);

      await writer.transact({
        fence: writer.fence,
        guards: [{ target: scopeRef(groupA), expected: createdVersion }],
        changes: [
          {
            op: "put",
            target: lifecycleRef(groupA),
            expected: createdVersion,
            value: { state: "archived" },
          },
        ],
      });
      assert.deepEqual(await directory.waitFor((_entries, index) => index === 3), [
        {
          groupId: groupA,
          scope: "named",
          tool: "losik",
          name: "7B",
          state: "archived",
        },
      ]);

      await writer.transact({
        fence: writer.fence,
        guards: [],
        changes: groupInitChanges(groupB, participantB, "Kasia 1"),
      });
      assert.deepEqual(await directory.waitFor((_entries, index) => index === 4), [
        {
          groupId: groupA,
          scope: "named",
          tool: "losik",
          name: "7B",
          state: "archived",
        },
        {
          groupId: groupB,
          scope: "named",
          tool: "losik",
          name: "Lista",
          state: "active",
        },
      ]);
      assert.equal(renamed.revision, 2);
    } finally {
      directory.cleanup();
    }
  } finally {
    spy.restore();
  }
});

test("closing a store cleans active subscriptions", async (t) => {
  const ctx = createTestContext(t);
  const adminA = await ctx.open({ kind: "unpaired" });
  const adminB = await ctx.open({ kind: "unpaired" });
  const storeA = adminA.store;
  const storeB = adminB.store;
  const events = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
    storeA.subscribe({ kind: "profile", groupId: groupA }, listener, options),
  );
  const barrier = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
    storeB.subscribe({ kind: "profile", groupId: groupA }, listener, options),
  );
  try {
    await events.waitFor((rows) => rows.length === 0);
    await barrier.waitFor((rows) => rows.length === 0);
    adminA.close();
    const commit = await storeB.transact({
      fence: storeB.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA, "Ola 1"),
    });
    await barrier.waitFor((_rows, index) => index === 1);
    await drainEventLoop();
    assert.equal(commit.revision, 1);
    assert.equal(events.values.length, 1);
  } finally {
    events.cleanup();
    barrier.cleanup();
  }
});

test("terminates stale generation subscriptions and reports generation mismatch", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const oldGeneration = uuid(211);
  const newGeneration = uuid(212);
  const admin = await ctx.open({ kind: "unpaired" }, { generation: oldGeneration });
  const store = admin.store;
  let staleErrors = 0;
  const events = collectSubscription<readonly StoredRecordFor<"profile">[]>((listener, options) =>
    store.subscribe({ kind: "profile", groupId: groupA }, listener, {
      onError: (error) => {
        staleErrors += 1;
        options.onError?.(error);
      },
    }),
  );
  try {
    await events.waitFor((rows) => rows.length === 0);

    await replaceStoredMetaGeneration(ctx.factory, newGeneration);
    const error = await rejectionOf(() => events.waitFor(() => false));
    assert.ok(error instanceof storage.GenerationMismatchError);
    assert.equal(staleErrors, 1);

    const newAdmin = await ctx.open({ kind: "unpaired" }, { generation: newGeneration });
    const newStore = newAdmin.store;
    const barrier = collectSubscription<readonly StoredRecordFor<"profile">[]>(
      (listener, options) =>
        newStore.subscribe({ kind: "profile", groupId: groupA }, listener, options),
    );
    try {
      await barrier.waitFor((rows) => rows.length === 0);
      await newStore.transact({
        fence: newStore.fence,
        guards: [],
        changes: groupInitChanges(groupA, participantA, "Ola 1"),
      });
      await barrier.waitFor((_rows, index) => index === 1);
      await drainEventLoop();
      assert.equal(staleErrors, 1);
      assert.equal(events.values.length, 1);
    } finally {
      barrier.cleanup();
    }
  } finally {
    events.cleanup();
  }
});

test("does not requery scoped subscribers for unrelated revision updates", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const admin = await ctx.open({ kind: "unpaired" });
    const store = admin.store;
    const pupilEvents = collectSubscription<readonly StoredRecordFor<"profile">[]>(
      (listener, options) =>
        store.subscribe({ kind: "profile", groupId: groupA }, listener, options),
    );
    const scoreEvents = collectSubscription<readonly StoredRecordFor<"score">[]>(
      (listener, options) =>
        store.subscribe({ kind: "score", tournamentId: tournamentA }, listener, options),
    );
    try {
      await pupilEvents.waitFor((rows) => rows.length === 0);
      await scoreEvents.waitFor((rows) => rows.length === 0);
      spy.clear();

      const firstScore = await store.transact({
        fence: store.fence,
        guards: [],
        changes: [
          {
            op: "put",
            target: playRef(tournamentA),
            expected: "absent",
            value: playValue("open"),
          },
          {
            op: "put",
            target: scheduleRef(tournamentA),
            expected: "absent",
            value: scheduleValue([matchA, matchB]),
          },
          {
            op: "put",
            target: occupancyRef(tournamentA),
            expected: "absent",
            value: occupancyValue([0, 1]),
          },
          {
            op: "put",
            target: scoreRef(tournamentA, matchA),
            expected: "absent",
            value: score(0, 0),
          },
          {
            op: "put",
            target: scoreRef(tournamentA, matchB),
            expected: "absent",
            value: score(0, 0),
          },
        ],
      });
      const firstVersion = commitToken(firstScore);
      await scoreEvents.waitFor((rows, index) => index === 1 && rows.length === 2);
      await store.transact({
        fence: store.fence,
        guards: tournamentScoreGuards(tournamentA, firstVersion),
        changes: [
          {
            op: "put",
            target: scoreRef(tournamentA, matchB),
            expected: firstVersion,
            value: score(2, 1),
          },
        ],
      });
      await scoreEvents.waitFor((rows, index) => index === 2 && rows.length === 2);
      await drainEventLoop();
      assert.equal(
        spy.calls.filter((call) => call.store === "profiles").length,
        0,
        JSON.stringify(spy.calls),
      );
    } finally {
      pupilEvents.cleanup();
      scoreEvents.cleanup();
    }
  } finally {
    spy.restore();
  }
});
