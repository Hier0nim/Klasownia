import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { gameRef, quickRef, timerRef } from "../../../src/classroom/records.ts";
import {
  GenerationMismatchError,
  TOOL_OWNERS,
  ValidationError,
  initialQuickValue,
  initialTimerValue,
} from "../../../src/storage/index.ts";
import type { GameRecord, RecordGuard, StoredRecord } from "../../../src/storage/types.ts";
import {
  acknowledgeReplicaPending,
  applyReplicaPull,
  hasDirtyReplicaScopes,
  quarantineReplicaPending,
  readReplicaState,
} from "../../../src/storage/replica.ts";
import { StorageDatabase } from "../../../src/storage/schema.ts";
import { commitToken, rejectionOf } from "../../support/storage/store.ts";
import { groupInitChanges, profileRef, uuid } from "../../support/records.ts";
import { hasPending, installSnapshot, openReplica } from "../../../src/sync/delivery.ts";
import { openTool } from "../../../src/app/tool-store.ts";

function gameValue(id: string, name = "Lekcja"): GameRecord {
  return {
    header: { id, name },
    data: {
      teams: [],
      matches: [],
      courts: 1,
      duration: 30,
      minutes: 4,
      change: 1,
      score: true,
      stage: "setup",
    },
  };
}

function gameRecord(id: string, value: GameRecord, version: string): StoredRecord {
  return { kind: "game", target: gameRef(id), value, version };
}

function decodePending(bytes: Uint8Array): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

function workspace(): string {
  return crypto.randomUUID();
}

function baselineRecords(): StoredRecord[] {
  return [
    {
      kind: "timer",
      target: timerRef(),
      value: initialTimerValue(),
      version: uuid(890),
    },
    ...TOOL_OWNERS.map((tool, index): StoredRecord => ({
      kind: "quick",
      target: quickRef(tool),
      value: initialQuickValue(),
      version: uuid(891 + index),
    })),
  ];
}

function fullSnapshot(
  generation: string,
  cursor: number,
  records: readonly StoredRecord[] = [],
  deleted: readonly RecordGuard[] = [],
) {
  return { generation, cursor, records: [...baselineRecords(), ...records], deleted };
}

function groupRecords(
  groupId: string,
  participantId: string,
  displayName: string,
  version: string,
): StoredRecord[] {
  return groupInitChanges(groupId, participantId, displayName).map((change) => {
    if (change.op !== "put") throw new Error("Group initialization only puts.");
    return {
      kind: change.target.kind,
      target: change.target,
      value: change.value,
      version,
    } as unknown as StoredRecord;
  });
}

test("openReplica encodes durable pending UTF-8 JSON with optional game bases", async (t) => {
  const workspaceId = workspace();
  const generation = crypto.randomUUID();
  const gameId = "lekcja/gra:1";
  const otherGameId = "lekcja/gra:2";
  let admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  const store = admin.store;

  const firstGame = gameValue(gameId);
  const created = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [{ op: "put", target: gameRef(gameId), expected: "absent", value: firstGame }],
  });
  const firstVersion = commitToken(created);
  const firstPending = await admin.getPending(firstVersion);
  assert.ok(firstPending);
  assert.equal(await hasPending(admin), true);
  const firstBody = decodePending(firstPending.bytes);
  assert.deepEqual(Object.keys(firstBody), [
    "workspaceId",
    "batchId",
    "generation",
    "guards",
    "changes",
  ]);
  assert.deepEqual(firstBody, {
    workspaceId,
    batchId: firstVersion,
    generation,
    guards: [],
    changes: [{ op: "put", target: gameRef(gameId), expected: "absent", value: firstGame }],
  });

  const updatedGame = gameValue(gameId, "Nowa nazwa");
  const updated = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [{ op: "put", target: gameRef(gameId), expected: firstVersion, value: updatedGame }],
  });
  const updatedVersion = commitToken(updated);
  const updatedBody = decodePending((await admin.getPending(updatedVersion))!.bytes);
  assert.deepEqual(Object.keys(updatedBody), [
    "workspaceId",
    "batchId",
    "generation",
    "guards",
    "changes",
    "gameBases",
  ]);
  assert.deepEqual(updatedBody["gameBases"], [{ gameId, value: firstGame }]);
  assert.deepEqual(updatedBody["changes"], [
    { op: "put", target: gameRef(gameId), expected: firstVersion, value: updatedGame },
  ]);

  const mixed = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef(gameId),
        expected: updatedVersion,
        value: gameValue(gameId, "Trzecia"),
      },
      {
        op: "put",
        target: gameRef(otherGameId),
        expected: "absent",
        value: gameValue(otherGameId),
      },
    ],
  });
  const mixedBody = decodePending((await admin.getPending(commitToken(mixed)))!.bytes);
  assert.deepEqual(mixedBody["gameBases"], [{ gameId, value: updatedGame }]);

  const durable = await admin.listPending();
  admin.close();
  admin = await openReplica(workspaceId);
  const reopened = await admin.listPending();
  assert.deepEqual(
    reopened.map((row) => ({ batchId: row.batchId, bytes: row.bytes, revision: row.revision })),
    durable.map((row) => ({ batchId: row.batchId, bytes: row.bytes, revision: row.revision })),
  );
  assert.deepEqual(decodePending(reopened[1]!.bytes)["gameBases"], [{ gameId, value: firstGame }]);
});

test("installSnapshot enrolls, replaces, preserves drafts and fences old generations", async (t) => {
  const workspaceId = workspace();
  const generationOne = crypto.randomUUID();
  const generationTwo = crypto.randomUUID();
  const gameId = "lekcja/gra:1";
  const nextGameId = "lekcja/gra:2";
  const draftKey = crypto.randomUUID();
  const owner = uuid(700);
  const draftValue = { text: "szkic", nested: { step: 2 } };
  let admin = await openReplica(workspaceId, generationOne);
  t.after(() => admin.close());
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [],
    recoveries: [{ op: "put", key: draftKey, owner, expected: "absent", value: draftValue }],
  });
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef(gameId),
        expected: "absent",
        value: gameValue(gameId, "Lokalna"),
      },
    ],
  });
  assert.equal(await hasPending(admin), true);

  const deletedTarget = profileRef(uuid(701), uuid(702));
  const deletedGuard: RecordGuard = {
    target: deletedTarget,
    expected: uuid(703),
  };
  const snapshotGame = gameRecord(gameId, gameValue(gameId, "Zapis"), uuid(704));
  await installSnapshot(admin, fullSnapshot(generationOne, 4, [snapshotGame], [deletedGuard]));
  assert.deepEqual(await admin.listPending(), []);
  assert.deepEqual(await admin.store.read(gameRef(gameId)), snapshotGame);
  const observed = await admin.store.observe([deletedTarget]);
  assert.deepEqual(observed.records, [
    { kind: "profile", status: "deleted", target: deletedTarget, version: deletedGuard.expected },
  ]);
  assert.deepEqual(await readReplicaState(admin), {
    workspaceId,
    generation: generationOne,
    cursor: 4,
    installed: true,
  });
  assert.deepEqual((await admin.store.getRecovery(draftKey))?.value, draftValue);
  assert.ok((await admin.store.listRecoveries(workspaceId)).length >= 1);

  const oldPeers = await openReplica(workspaceId);
  t.after(() => oldPeers.close());
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef(nextGameId),
        expected: "absent",
        value: gameValue(nextGameId, "Oczekująca"),
      },
    ],
  });
  const replacement = gameRecord(nextGameId, gameValue(nextGameId, "Nowa"), uuid(705));
  await installSnapshot(oldPeers, fullSnapshot(generationTwo, 2, [replacement]));

  const fencedRead = await rejectionOf(() => admin.store.read(gameRef(gameId)));
  assert.ok(fencedRead instanceof GenerationMismatchError);
  const fencedWrite = await rejectionOf(() =>
    admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(gameId),
          expected: uuid(704),
          value: gameValue(gameId, "Spóźniona"),
        },
      ],
    }),
  );
  assert.ok(fencedWrite instanceof GenerationMismatchError);
  const oldOpen = await rejectionOf(() => openReplica(workspaceId, generationOne));
  assert.ok(oldOpen instanceof GenerationMismatchError);

  const next = await openReplica(workspaceId, generationTwo);
  t.after(() => next.close());
  assert.deepEqual(await readReplicaState(next), {
    workspaceId,
    generation: generationTwo,
    cursor: 2,
    installed: true,
  });
  assert.deepEqual(await next.store.read(gameRef(nextGameId)), replacement);
  assert.equal(await next.store.read(gameRef(gameId)), undefined);
  assert.deepEqual((await next.store.getRecovery(draftKey))?.value, draftValue);
  assert.deepEqual(await next.listPending(), []);
  const invalidReplacement = await rejectionOf(() =>
    installSnapshot(
      next,
      fullSnapshot(
        generationTwo,
        2,
        [replacement],
        [{ target: replacement.target, expected: uuid(706) }],
      ),
    ),
  );
  assert.ok(invalidReplacement instanceof ValidationError);
  const incompleteReplacement = await rejectionOf(() =>
    installSnapshot(next, {
      generation: generationTwo,
      cursor: 2,
      records: [replacement],
      deleted: [],
    }),
  );
  assert.ok(incompleteReplacement instanceof ValidationError);
  assert.deepEqual(await next.store.read(gameRef(nextGameId)), replacement);
});

for (const reverse of [false, true])
  test(`conflicting draft moves preserve both local slots and allow unrelated pulls (reverse: ${reverse})`, async (t) => {
    const generation = crypto.randomUUID();
    const admin = await openReplica(workspace(), generation);
    t.after(() => admin.close());
    const roster = { classId: crypto.randomUUID(), label: "7B", students: [], excluded: [] };
    const local = { ...gameValue("local"), roster };
    const remote = gameRecord("remote", { ...gameValue("remote"), roster }, uuid(801));
    const oldRoster = { ...roster, classId: crypto.randomUUID() };
    const previous = gameRecord("remote", { ...gameValue("remote"), roster: oldRoster }, uuid(800));
    const replacement = gameRecord(
      "replacement",
      { ...gameValue("replacement"), roster: oldRoster },
      uuid(802),
    );
    const unrelated = gameRecord("unrelated", gameValue("unrelated"), uuid(803));
    await installSnapshot(admin, fullSnapshot(generation, 1, [previous]));
    const batch = commitToken(
      await admin.store.transact({
        fence: admin.store.fence,
        guards: [],
        changes: [{ op: "put", target: gameRef("local"), expected: "absent", value: local }],
      }),
    );
    await quarantineReplicaPending(admin, batch, "conflict");
    await applyReplicaPull(admin, generation, 1, {
      generation,
      cursor: 2,
      records: reverse ? [replacement, remote, unrelated] : [remote, replacement, unrelated],
      deleted: [],
    });
    assert.deepEqual(await admin.store.list<"game">({ kind: "game" }), [
      gameRecord("local", local, batch),
      previous,
      unrelated,
    ]);
  });

test("complete pulls install same-version game changes and advance the cursor atomically", async (t) => {
  const workspaceId = workspace();
  const generation = crypto.randomUUID();
  const gameId = "lekcja/gra:1";
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  const versionOne = uuid(801);
  await installSnapshot(
    admin,
    fullSnapshot(generation, 5, [gameRecord(gameId, gameValue(gameId, "Pierwsza"), versionOne)]),
  );
  const pending = await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef("lekcja/gra:2"),
        expected: "absent",
        value: gameValue("lekcja/gra:2", "Lokalna"),
      },
    ],
  });
  const pendingBatch = commitToken(pending);
  const blocked = await applyReplicaPull(admin, generation, 5, {
    generation,
    cursor: 6,
    records: [gameRecord(gameId, gameValue(gameId, "Scalona"), versionOne)],
    deleted: [],
  });
  assert.equal(blocked, "pending");
  assert.equal((await admin.store.read(gameRef(gameId)))?.value.header.name, "Pierwsza");
  await acknowledgeReplicaPending(admin, pendingBatch);

  let published!: () => void;
  const updated = new Promise<void>((resolve) => {
    published = resolve;
  });
  const games = await openTool<"game">(
    admin.store,
    { kind: "game" },
    (game) => game.header.id,
    (values, unchanged) => {
      if (!unchanged.has(gameId) && values.some((game) => game.header.name === "Scalona"))
        published();
    },
    (error) => assert.fail(String(error)),
  );
  t.after(games.close);
  const deletedTarget = gameRef("lekcja/gra:usunieta");
  const deletedVersion = uuid(804);
  assert.equal(
    await applyReplicaPull(admin, generation, 5, {
      generation,
      cursor: 6,
      records: [gameRecord(gameId, gameValue(gameId, "Scalona"), versionOne)],
      deleted: [{ target: deletedTarget, expected: deletedVersion }],
    }),
    "applied",
  );
  await updated;
  assert.deepEqual(await admin.store.read(gameRef(gameId)), {
    kind: "game",
    target: gameRef(gameId),
    value: gameValue(gameId, "Scalona"),
    version: versionOne,
  });
  assert.deepEqual((await admin.store.observe([deletedTarget])).records, [
    { kind: "game", status: "deleted", target: deletedTarget, version: deletedVersion },
  ]);
  assert.deepEqual(await readReplicaState(admin), {
    workspaceId,
    generation,
    cursor: 6,
    installed: true,
  });

  const stale = await applyReplicaPull(admin, generation, 5, {
    generation,
    cursor: 7,
    records: [],
    deleted: [],
  });
  assert.equal(stale, "stale");
  const duplicate = await rejectionOf(() =>
    applyReplicaPull(admin, generation, 6, {
      generation,
      cursor: 7,
      records: [
        gameRecord(gameId, gameValue(gameId, "A"), versionOne),
        gameRecord(gameId, gameValue(gameId, "B"), versionOne),
      ],
      deleted: [],
    }),
  );
  assert.ok(duplicate instanceof ValidationError);
  const backwards = await rejectionOf(() =>
    applyReplicaPull(admin, generation, 6, {
      generation,
      cursor: 5,
      records: [],
      deleted: [],
    }),
  );
  assert.ok(backwards instanceof ValidationError);
  const nonAdvancing = await rejectionOf(() =>
    applyReplicaPull(admin, generation, 6, {
      generation,
      cursor: 6,
      records: [{ ...gameRecord(gameId, gameValue(gameId, "Zmiana"), versionOne) }],
      deleted: [],
    }),
  );
  assert.ok(nonAdvancing instanceof ValidationError);
  const wrongGeneration = await rejectionOf(() =>
    applyReplicaPull(admin, generation, 6, {
      generation: crypto.randomUUID(),
      cursor: 7,
      records: [],
      deleted: [],
    }),
  );
  assert.ok(wrongGeneration instanceof GenerationMismatchError);
  assert.deepEqual(await readReplicaState(admin), {
    workspaceId,
    generation,
    cursor: 6,
    installed: true,
  });
  assert.equal((await admin.store.read(gameRef(gameId)))?.value.header.name, "Scalona");

  const restoredRecord = gameRecord(
    "lekcja/gra:usunieta",
    gameValue("lekcja/gra:usunieta", "Wróciła"),
    uuid(805),
  );
  assert.equal(
    await applyReplicaPull(admin, generation, 6, {
      generation,
      cursor: 7,
      records: [restoredRecord],
      deleted: [],
    }),
    "applied",
  );
  assert.deepEqual(await admin.store.read(deletedTarget), restoredRecord);
  assert.equal((await admin.store.observe([deletedTarget])).records[0]?.status, "present");
});

test("pull integrity validation rolls back an incoherent visible state", async (t) => {
  const workspaceId = workspace();
  const generation = crypto.randomUUID();
  const groupId = uuid(850);
  const participantId = uuid(851);
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(
    admin,
    fullSnapshot(generation, 2, groupRecords(groupId, participantId, "Ola", uuid(852))),
  );
  const profile = profileRef(groupId, participantId);
  const before = await admin.store.read(profile);
  const invalid = await rejectionOf(() =>
    applyReplicaPull(admin, generation, 2, {
      generation,
      cursor: 3,
      records: [],
      deleted: [{ target: profile, expected: uuid(853) }],
    }),
  );
  assert.ok(invalid instanceof ValidationError);
  assert.deepEqual(await admin.store.read(profile), before);
  assert.equal((await readReplicaState(admin)).cursor, 2);
});

test("quarantine removes only transitive expected-token descendants and keeps unrelated batches", async (t) => {
  const workspaceId = workspace();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  const put = async (gameId: string, expected: string, name: string) =>
    commitToken(
      await admin.store.transact({
        fence: admin.store.fence,
        guards: [],
        changes: [
          {
            op: "put",
            target: gameRef(gameId),
            expected,
            value: gameValue(gameId, name),
          },
        ],
      }),
    );
  const a = await put("lekcja/gra:a", "absent", "A1");
  const b = await put("lekcja/gra:b", "absent", "B1");
  const c = await put("lekcja/gra:c", "absent", "C1");
  const d = await put("lekcja/gra:a", a, "A2");
  const e = await put("lekcja/gra:a", d, "A3");
  const f = commitToken(
    await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef("lekcja/gra:a"),
          expected: e,
          value: gameValue("lekcja/gra:a", "A4"),
        },
        {
          op: "put",
          target: gameRef("lekcja/gra:b"),
          expected: b,
          value: gameValue("lekcja/gra:b", "B2"),
        },
      ],
    }),
  );
  const h = await put("lekcja/gra:b", f, "B3");
  const i = await put("lekcja/gra:c", c, "C2");

  const quarantined = await quarantineReplicaPending(admin, a, "conflict");
  assert.deepEqual(quarantined, [a, d, e, f, h]);
  assert.deepEqual(
    (await admin.listPending()).map((row) => row.batchId),
    [b, c, i],
  );
  assert.equal(await hasDirtyReplicaScopes(admin), true);
  const recoveries = await admin.store.listRecoveries(workspaceId);
  const recoveredBatches = recoveries
    .map((row) => row.value as { payload?: { batchId?: unknown } })
    .map((value) => value.payload?.batchId)
    .sort();
  assert.deepEqual(recoveredBatches, [a, d, e, f, h].sort());

  const db = new StorageDatabase(
    `klasownia-classroom-enrolled-${encodeURIComponent(workspaceId)}`,
    {},
  );
  await db.open();
  try {
    assert.deepEqual((await db.dirtyScopes.toArray()).map((row) => row.scope).sort(), [
      "game:lekcja/gra:a",
      "game:lekcja/gra:b",
    ]);
  } finally {
    db.close();
  }
});
