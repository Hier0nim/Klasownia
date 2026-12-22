import test from "node:test";
import assert from "node:assert/strict";
import { createTestContext } from "../../support/storage/store.ts";
import {
  groupInitChanges,
  occupancyRef,
  occupancyValue,
  playRef,
  playValue,
  scheduleRef,
  scheduleValue,
  scopeValue,
  scoreRef,
  scoreValue,
  uuid,
} from "../../support/records.ts";
import {
  gameRef,
  initialQuickValue,
  initialTimerValue,
  parseGameValue,
  quickRef,
  timerRef,
} from "../../../src/classroom/records.ts";
import { TOOL_OWNERS, type GameRecord } from "../../../src/storage/index.ts";

test("native backup restores the schedule, occupied slots, played score and team IDs", async (t) => {
  const source = createTestContext(t);
  const destination = createTestContext(t);
  const id = uuid(10);
  const match = uuid(11);
  const gameId = "gra-1";
  const game: GameRecord = {
    header: { id: gameId, name: "Gra" },
    data: {
      teams: [
        { teamId: uuid(20), name: "Sowy", members: [] },
        { teamId: uuid(21), name: "Lisy", members: [] },
      ],
      matches: [
        {
          a: 0,
          b: 1,
          slot: 1,
          court: 1,
          score: [0, 0],
          started: true,
          done: false,
          clock: { seconds: 240, left: 240, ends: 0 },
        },
      ],
      courts: 1,
      duration: 30,
      minutes: 4,
      change: 1,
      score: true,
      stage: "live",
    },
  };
  const file = JSON.stringify({
    format: "klasownia",
    version: 2,
    records: [
      { target: timerRef(), value: initialTimerValue() },
      ...TOOL_OWNERS.map((tool) => ({ target: quickRef(tool), value: initialQuickValue() })),
      { target: playRef(id), value: playValue("open") },
      { target: scheduleRef(id), value: scheduleValue([match]) },
      { target: occupancyRef(id), value: occupancyValue([0, 1]) },
      { target: scoreRef(id, match), value: scoreValue(3, 2) },
      { target: gameRef(gameId), value: game },
    ],
  });
  const sourceAdmin = await source.open();
  await sourceAdmin.previewBackup(file).restore();
  const exported = await sourceAdmin.exportBackup();
  const receiving = await destination.open();
  await receiving.previewBackup(exported).restore();
  assert.deepEqual((await receiving.store.read(scoreRef(id, match)))?.value, {
    home: 3,
    away: 2,
  });
  assert.deepEqual((await receiving.store.read(scheduleRef(id)))?.value, {
    matchIds: [match],
  });
  assert.deepEqual((await receiving.store.read(occupancyRef(id)))?.value, {
    slotIndices: [0, 1],
  });
  assert.deepEqual((await receiving.store.read(playRef(id)))?.value, { state: "open" });
  assert.deepEqual(
    parseGameValue((await receiving.store.read(gameRef(gameId)))?.value, "game", gameId),
    game,
  );
  assert.equal(await receiving.exportBackup(), exported);
});

test("the classroom database reopens a populated class and transfers it without local drafts", async (t) => {
  const source = createTestContext(t);
  const destination = createTestContext(t);
  const admin = await source.open();
  const groupId = uuid(1);
  const personId = uuid(2);
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: groupInitChanges(groupId, personId, "Ala", scopeValue("class"), "7B"),
  });
  const snapshot = await admin.store.readGroup(groupId);
  admin.close();
  const reopened = await source.open();
  const databases = await source.factory.databases();
  assert.deepEqual(
    databases.map((row: IDBDatabaseInfo) => row.name),
    ["klasownia-classroom-unpaired"],
  );
  assert.deepEqual(await reopened.store.readGroup(groupId), snapshot);
  const file = await reopened.exportBackup();
  const receiving = await destination.open();
  await receiving.previewBackup(file).restore();
  assert.equal(await receiving.exportBackup(), file);
  assert.equal(
    (await receiving.store.readGroup(groupId)).profiles.get(personId)?.value.displayName,
    "Ala",
  );
});
