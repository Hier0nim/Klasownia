import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { Dexie } from "dexie";
import {
  cabinetRef,
  gameRef,
  initialQuickValue,
  initialTimerValue,
  parseCabinetValue,
  parseGameValue,
  parseRecordValueForTarget,
  refKey,
  validateRecordRef,
  validateScopedRef,
} from "../../../src/classroom/records.ts";
import type {
  CabinetRecord,
  GameRecord,
  RecordChange,
  StoredRecordFor,
} from "../../../src/storage/index.ts";
import { TOOL_OWNERS, ValidationError } from "../../../src/storage/index.ts";
import { storageSchemaV1, TIMER_ROW_ID } from "../../../src/storage/schema.ts";
import { prepareTransaction } from "../../../src/storage/validation.ts";
import { groupInitChanges, profileRef, uuid } from "../../support/records.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";
import { collectSubscription } from "../../support/storage/subscriptions.ts";
import { IDBKeyRange } from "fake-indexeddb";

const gameId = 'lekcja/7B "mecz":1';
const otherGameId = "lekcja/2";
const cabinetId = 'zestaw/ą "skrytki":1';

function roster() {
  return {
    classId: "7b",
    label: "7B",
    students: [{ id: "s1", name: "Ala" }],
    excluded: [],
  };
}

function gameValue(id = gameId, name = "Lekcja"): GameRecord {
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

test("two tabs cannot start separate drafts for the same group", async (t) => {
  const context = createTestContext(t);
  const { store } = await context.open();
  const { store: peer } = await context.open();
  const group = { ...roster(), classId: crypto.randomUUID() };
  function save(db: typeof store, id: string, expected = "absent", archived = false) {
    return db.transact({
      fence: db.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(id),
          expected,
          value: { ...gameValue(id), roster: group, archived },
        },
      ],
    });
  }
  const version = commitToken(await save(store, gameId));
  await assert.rejects(save(peer, otherGameId), { name: "GuardConflictError" });
  await save(store, gameId, version, true);
  await save(peer, otherGameId);
});

test("the active game cannot move a started fixture or rewrite its pairing", async (t) => {
  const { store } = await createTestContext(t).open();
  const value = gameValue();
  value.data.stage = "live";
  value.data.courts = 2;
  value.data.teams = [
    { name: "A", members: [] },
    { name: "B", members: [] },
  ];
  value.data.matches = [
    {
      a: 0,
      b: 1,
      slot: 1,
      court: 1,
      started: true,
      done: false,
      score: [1, 0],
      clock: { seconds: 60, left: 60, ends: 0 },
    },
  ];
  const save = (expected: string) =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target: gameRef(gameId), expected, value }],
    });
  const version = commitToken(await save("absent"));
  const match = value.data.matches[0];
  match.court = 2;
  await assert.rejects(save(version), ValidationError);
  match.court = 1;
  match.slot = 2;
  await assert.rejects(save(version), ValidationError);
  match.slot = 1;
  match.score = [2, 0];
  await save(version);
});

for (const variant of ["missing", "duplicate", "distinct"] as const) {
  test(`live games with ${variant} team IDs reject reorder but keep score and clock edits`, async (t) => {
    const { store } = await createTestContext(t).open();
    const value = gameValue("cup", "Cup");
    value.data.stage = "live";
    value.data.teams = ["A", "B"].map((name) => ({
      name,
      members: [],
      ...(variant === "missing"
        ? {}
        : { teamId: variant === "duplicate" ? "same" : name.toLowerCase() }),
    }));
    value.data.matches = [
      {
        a: 0,
        b: 1,
        slot: 1,
        court: 1,
        started: true,
        done: false,
        score: [1, 0],
        clock: { seconds: 60, left: 60, ends: 0 },
      },
    ];
    const save = (expected: string) =>
      store.transact({
        fence: store.fence,
        guards: [],
        changes: [{ op: "put", target: gameRef("cup"), expected, value }],
      });
    const version = commitToken(await save("absent"));
    const teams = value.data.teams;
    value.data.teams = [...teams].reverse();
    await assert.rejects(save(version), ValidationError);
    assert.deepEqual((await store.read(gameRef("cup")))?.value, {
      ...value,
      data: { ...value.data, teams },
    });
    value.data.teams = teams;
    value.data.matches[0].score = [2, 0];
    value.data.matches[0].clock.left = 45;
    await save(version);
    const saved = (await store.read(gameRef("cup")))?.value.data;
    assert.deepEqual(saved?.teams, teams);
    assert.deepEqual(saved?.matches[0].score, [2, 0]);
    assert.equal(saved?.matches[0].clock.left, 45);
  });
}

function cabinetValue(id = cabinetId): CabinetRecord {
  return {
    machine: {
      id,
      name: "Zadania",
      color: 1,
      demo: false,
      tasks: [{ id: "t1", title: "Zadanie", url: "https://example.org/zadanie" }],
      round: { number: 1, boxes: [{ id: "b1", taskId: "t1", opened: false }] },
    },
    session: {
      mode: "single",
      drawn: [],
      queue: [],
      current: "",
      served: [],
      roundId: "b1",
      rosterKey: "class:7b",
      rosterLabel: "7B",
      students: [{ id: "s1", name: "Ala" }],
      roster: roster().students,
      guests: [],
    },
  };
}

test("game and cabinet shapes and UI IDs are validated against their targets", () => {
  assert.deepEqual(parseGameValue(gameValue(), "game"), gameValue());
  assert.deepEqual(
    parseRecordValueForTarget(
      gameRef(gameId),
      { ...gameValue(), roster: roster(), archived: true },
      "game",
    ),
    { ...gameValue(), roster: roster(), archived: true },
  );
  assert.deepEqual(parseCabinetValue(cabinetValue(), "cabinet"), cabinetValue());
  const withoutDemo = cabinetValue();
  delete withoutDemo.machine.demo;
  assert.equal("demo" in parseCabinetValue(withoutDemo, "cabinet").machine, false);

  for (const id of ["", "x".repeat(129), null, 42]) {
    assert.throws(() => validateRecordRef({ kind: "game", gameId: id }, "target"), ValidationError);
    assert.throws(
      () => validateRecordRef({ kind: "cabinet", cabinetId: id }, "target"),
      ValidationError,
    );
  }
  const quotedId = 'lekcja/"cyt"\\ą:1';
  assert.deepEqual(validateRecordRef({ kind: "game", gameId: quotedId }, "target"), {
    kind: "game",
    gameId: quotedId,
  });
  assert.deepEqual(validateScopedRef({ kind: "game" }, "scope"), { kind: "game" });
  assert.deepEqual(validateScopedRef({ kind: "cabinet" }, "scope"), { kind: "cabinet" });
  assert.throws(() => validateScopedRef({ kind: "game", gameId }, "scope"), /unknown field|gameId/);
  assert.throws(
    () => validateRecordRef({ kind: "game", gameId, cabinetId }, "target"),
    ValidationError,
  );
  assert.notEqual(refKey(gameRef('a"b')), refKey(gameRef("a\\b")));

  assert.throws(
    () => parseRecordValueForTarget(gameRef(gameId), gameValue(otherGameId), "game"),
    /match gameId/,
  );
  assert.throws(
    () => parseRecordValueForTarget(cabinetRef(cabinetId), cabinetValue("other"), "cabinet"),
    /match cabinetId/,
  );
  assert.throws(() => parseGameValue({ ...gameValue(), extra: true }, "game"), ValidationError);
  assert.throws(
    () =>
      parseGameValue({ ...gameValue(), header: { ...gameValue().header, extra: true } }, "game"),
    ValidationError,
  );
  assert.throws(
    () => parseGameValue({ ...gameValue(), data: { ...gameValue().data, courts: 0 } }, "game"),
    ValidationError,
  );
  assert.throws(
    () => parseGameValue({ ...gameValue(), roster: { ...roster(), excluded: [""] } }, "game"),
    ValidationError,
  );
  assert.throws(
    () =>
      parseCabinetValue(
        {
          ...cabinetValue(),
          machine: {
            ...cabinetValue().machine,
            tasks: [{ id: "t1", title: "x", url: "javascript:alert(1)" }],
          },
        },
        "cabinet",
      ),
    /valid Paczkomat/,
  );
  assert.throws(
    () =>
      parseCabinetValue(
        { ...cabinetValue(), session: { ...cabinetValue().session!, mode: "other" } },
        "cabinet",
      ),
    /locker session/,
  );
  assert.throws(
    () =>
      parseCabinetValue(
        { ...cabinetValue(), session: { ...cabinetValue().session!, roundId: "old" } },
        "cabinet",
      ),
    /current locker round/,
  );
  assert.throws(
    () => parseCabinetValue({ ...cabinetValue(), extra: true }, "cabinet"),
    ValidationError,
  );

  const fence = { generation: uuid(1) };
  const validChanges: readonly RecordChange[] = [
    { op: "put", target: gameRef(gameId), expected: "absent", value: gameValue() },
    { op: "put", target: cabinetRef(cabinetId), expected: "absent", value: cabinetValue() },
  ];
  assert.doesNotThrow(() => prepareTransaction({ fence, guards: [], changes: validChanges }));
  for (const change of validChanges) {
    assert.doesNotThrow(() =>
      prepareTransaction({
        fence,
        guards: [],
        changes: [{ op: "remove", target: change.target, expected: uuid(2) }],
      }),
    );
  }
  assert.throws(
    () =>
      prepareTransaction({
        fence,
        guards: [],
        changes: [
          {
            op: "put",
            target: gameRef(gameId),
            expected: "absent",
            value: gameValue(otherGameId),
          },
        ],
      }),
    /match gameId/,
  );
  assert.throws(
    () => prepareTransaction({ fence, guards: [], changes: [validChanges[0]!, validChanges[0]!] }),
    /Duplicate target/,
  );
});

test("game and cabinet records support global views, optimistic updates, deletion and tombstones", async (t) => {
  const ctx = createTestContext(t);
  const writerAdmin = await ctx.open();
  const writer = writerAdmin.store;
  const reader = (await ctx.open()).store;
  const gameEvents = collectSubscription<readonly StoredRecordFor<"game">[]>((listener, options) =>
    reader.subscribe({ kind: "game" }, listener, options),
  );
  const cabinetEvents = collectSubscription<readonly StoredRecordFor<"cabinet">[]>(
    (listener, options) => reader.subscribe({ kind: "cabinet" }, listener, options),
  );
  try {
    await gameEvents.waitFor((rows) => rows.length === 0);
    await cabinetEvents.waitFor((rows) => rows.length === 0);
    const created = await writer.transact({
      fence: writer.fence,
      guards: [],
      changes: [
        { op: "put", target: gameRef(gameId), expected: "absent", value: gameValue() },
        { op: "put", target: cabinetRef(cabinetId), expected: "absent", value: cabinetValue() },
      ],
    });
    const versionOne = commitToken(created);
    assert.equal(created.revision, 1);
    assert.ok(created.changes.every((change) => change.token === versionOne));
    assert.deepEqual(await writer.read(gameRef(gameId)), {
      kind: "game",
      target: gameRef(gameId),
      value: gameValue(),
      version: versionOne,
    });
    assert.deepEqual(await writer.read(cabinetRef(cabinetId)), {
      kind: "cabinet",
      target: cabinetRef(cabinetId),
      value: cabinetValue(),
      version: versionOne,
    });
    assert.deepEqual(
      (await reader.list({ kind: "game" })).map((record) => record.target),
      [gameRef(gameId)],
    );
    assert.deepEqual(
      (await reader.list({ kind: "cabinet" })).map((record) => record.target),
      [cabinetRef(cabinetId)],
    );
    const firstGame = await gameEvents.waitFor((_rows, index) => index === 1);
    assert.deepEqual(firstGame[0]?.value, gameValue());
    const firstCabinet = await cabinetEvents.waitFor((_rows, index) => index === 1);
    assert.deepEqual(firstCabinet[0]?.value, cabinetValue());

    const updatedGame = { ...gameValue(gameId, "Nowa nazwa"), roster: roster(), archived: true };
    const updated = await writer.transact({
      fence: writer.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(gameId),
          expected: versionOne,
          value: updatedGame,
        },
      ],
    });
    const versionTwo = commitToken(updated);
    assert.deepEqual((await reader.read(gameRef(gameId)))?.value, updatedGame);
    const updatedSnapshot = await gameEvents.waitFor((_rows, index) => index === 2);
    assert.equal(updatedSnapshot[0]?.version, versionTwo);
    assert.equal(cabinetEvents.values.length, 2);
    const conflict = await rejectionOf(() =>
      reader.transact({
        fence: reader.fence,
        guards: [],
        changes: [{ op: "put", target: gameRef(gameId), expected: versionOne, value: gameValue() }],
      }),
    );
    assert.ok(conflict instanceof ctx.storage.GuardConflictError);

    await writer.transact({
      fence: writer.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(otherGameId),
          expected: "absent",
          value: gameValue(otherGameId, "Druga"),
        },
      ],
    });
    assert.deepEqual(
      (await reader.list({ kind: "game" })).map((record) => record.target.gameId).sort(),
      [gameId, otherGameId].sort(),
    );
    await gameEvents.waitFor((rows, index) => index === 3 && rows.length === 2);

    const removed = await writer.transact({
      fence: writer.fence,
      guards: [],
      changes: [{ op: "remove", target: cabinetRef(cabinetId), expected: versionOne }],
    });
    const versionThree = commitToken(removed);
    assert.equal(await writer.read(cabinetRef(cabinetId)), undefined);
    assert.deepEqual(await writer.list({ kind: "cabinet" }), []);
    const emptyCabinet = await cabinetEvents.waitFor((_rows, index) => index === 2);
    assert.deepEqual(emptyCabinet, []);
    const observed = await reader.observe([cabinetRef(cabinetId)]);
    assert.deepEqual(observed.records, [
      {
        kind: "cabinet",
        status: "deleted",
        target: cabinetRef(cabinetId),
        version: versionThree,
      },
    ]);
    const recreate = await rejectionOf(() =>
      writer.transact({
        fence: writer.fence,
        guards: [],
        changes: [
          { op: "put", target: cabinetRef(cabinetId), expected: "absent", value: cabinetValue() },
        ],
      }),
    );
    assert.ok(recreate instanceof ctx.storage.GuardConflictError);
    assert.equal(await writer.getRevision(), 4);
    assert.deepEqual(await writer.read(gameRef(gameId)), {
      kind: "game",
      target: gameRef(gameId),
      value: updatedGame,
      version: versionTwo,
    });
  } finally {
    gameEvents.cleanup();
    cabinetEvents.cleanup();
  }
});

test("backups restore, replace and reject invalid game and cabinet records", async (t) => {
  const sourceCtx = createTestContext(t);
  const destinationCtx = createTestContext(t);
  const sourceAdmin = await sourceCtx.open();
  const source = sourceAdmin.store;
  const game = { ...gameValue(), roster: roster() };
  const cabinet = cabinetValue();
  const removedGame = gameValue("usunięta");
  const first = await source.transact({
    fence: source.fence,
    guards: [],
    changes: [
      { op: "put", target: gameRef(gameId), expected: "absent", value: game },
      { op: "put", target: gameRef("usunięta"), expected: "absent", value: removedGame },
      { op: "put", target: cabinetRef(cabinetId), expected: "absent", value: cabinet },
    ],
  });
  const second = await source.transact({
    fence: source.fence,
    guards: [],
    changes: [
      {
        op: "remove",
        target: gameRef("usunięta"),
        expected: commitToken(first),
      },
    ],
  });
  assert.equal(second.revision, 2);
  const text = await sourceAdmin.exportBackup();
  const file = JSON.parse(text);
  assert.equal(
    file.records.some((row: { target: { kind: string } }) => row.target.kind === "game"),
    true,
  );
  assert.equal(
    file.records.some((row: { target: { kind: string } }) => row.target.kind === "cabinet"),
    true,
  );

  const destinationAdmin = await destinationCtx.open();
  const destination = destinationAdmin.store;
  await destinationAdmin.previewBackup(text).restore();
  assert.equal(await destinationAdmin.exportBackup(), text);
  assert.deepEqual(
    (await destination.list({ kind: "game" })).map((row) => row.target),
    [gameRef(gameId)],
  );
  assert.deepEqual((await destination.read(gameRef(gameId)))?.value, game);
  assert.deepEqual((await destination.read(cabinetRef(cabinetId)))?.value, cabinet);

  await destination.transact({
    fence: destination.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef("stara"),
        expected: "absent",
        value: gameValue("stara"),
      },
    ],
  });
  const revision = await destination.getRevision();
  await destinationAdmin.previewBackup(text).replace(revision);
  assert.equal(await destinationAdmin.exportBackup(), text);
  assert.equal(await destination.read(gameRef("stara")), undefined);
  const tombstone = await destination.observe([gameRef("stara")]);
  assert.equal(tombstone.records[0]?.status, "deleted");

  const wrongTarget = structuredClone(file);
  const wrongGame = wrongTarget.records.find(
    (row: { target: { kind: string } }) => row.target.kind === "game",
  );
  wrongGame.target.gameId = "inny";
  assert.throws(() => destinationAdmin.previewBackup(JSON.stringify(wrongTarget)), {
    name: "ValidationError",
  });
  const wrongCabinet = structuredClone(file);
  const cabinetRow = wrongCabinet.records.find(
    (row: { target: { kind: string } }) => row.target.kind === "cabinet",
  );
  cabinetRow.value.machine.id = "inny";
  assert.throws(() => destinationAdmin.previewBackup(JSON.stringify(wrongCabinet)), {
    name: "ValidationError",
  });
  const v1 = structuredClone(file);
  v1.version = 1;
  assert.throws(() => destinationAdmin.previewBackup(JSON.stringify(v1)), {
    name: "ValidationError",
  });
});

test("a populated version 1 database upgrades in place without losing records", async (t) => {
  const ctx = createTestContext(t);
  const generation = uuid(801);
  const groupId = uuid(802);
  const participantId = uuid(803);
  const removedId = uuid(804);
  const removedVersion = uuid(805);
  const legacy = new Dexie("klasownia-classroom-unpaired", {
    indexedDB: ctx.factory,
    IDBKeyRange,
  });
  legacy.version(1).stores(storageSchemaV1);
  await legacy.open();
  try {
    await legacy.transaction("rw", legacy.tables, async (tx) => {
      await tx.table("meta").bulkPut([
        { id: "generation", generation },
        { id: "workspace", revision: 5 },
      ]);
      await tx.table("timers").put({
        id: TIMER_ROW_ID,
        value: initialTimerValue(),
        version: generation,
      });
      await tx.table("quicks").bulkPut(
        TOOL_OWNERS.map((tool) => ({
          tool,
          value: initialQuickValue(),
          version: generation,
        })),
      );
      const tables: Record<string, string> = {
        profile: "profiles",
        scope: "scopes",
        lifecycle: "lifecycles",
        membership: "memberships",
        session: "sessions",
        draw: "draws",
        division: "divisions",
        name: "names",
        order: "orders",
      };
      for (const change of groupInitChanges(groupId, participantId, "Ola")) {
        if (change.op !== "put") continue;
        const row: Record<string, unknown> = {
          ...(change.target as unknown as Record<string, unknown>),
          value: change.value,
          version: generation,
        };
        delete row.kind;
        await tx.table(tables[change.target.kind]!).put(row);
      }
      await tx.table("tombstones").put({
        key: refKey(profileRef(groupId, removedId)),
        version: removedVersion,
        revision: 4,
      });
    });
  } finally {
    legacy.close();
  }

  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  assert.equal(await store.getRevision(), 5);
  assert.equal(
    (await store.readGroup(groupId)).profiles.get(participantId)?.value.displayName,
    "Ola",
  );
  const tombstone = await store.observe([profileRef(groupId, removedId)]);
  assert.deepEqual(tombstone.records, [
    {
      kind: "profile",
      status: "deleted",
      target: profileRef(groupId, removedId),
      version: removedVersion,
    },
  ]);

  const commit = await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      { op: "put", target: gameRef(gameId), expected: "absent", value: gameValue() },
      { op: "put", target: cabinetRef(cabinetId), expected: "absent", value: cabinetValue() },
    ],
  });
  assert.equal(commit.revision, 6);
  assert.deepEqual((await store.read(gameRef(gameId)))?.value, gameValue());
  assert.deepEqual((await store.read(cabinetRef(cabinetId)))?.value, cabinetValue());
  assert.equal(
    (await store.readGroup(groupId)).profiles.get(participantId)?.value.displayName,
    "Ola",
  );
  assert.deepEqual(
    (await ctx.factory.databases()).map((database) => database.name),
    ["klasownia-classroom-unpaired"],
  );
});
