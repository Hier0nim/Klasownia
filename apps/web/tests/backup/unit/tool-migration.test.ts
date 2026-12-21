import assert from "node:assert/strict";
import test from "node:test";
import { createTestContext } from "../../support/storage/store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { createBackup, parseBackup, restoredClassroom } from "../../../src/app/backup.ts";
import { initialWorkspace, seedDemoRosters, sampleId } from "../../../src/app/storage.ts";
import { initialState } from "../../../src/features/ocenomat/model.ts";
import { reviewBackup } from "../../../src/classroom/backup.ts";

test("v3 projections become durable tool records before replacement", async (t) => {
  const admin = await createTestContext(t).open();
  const state = initialWorkspace(true);
  seedDemoRosters(state);
  const students = state.classes[0].students;
  await seedGroup(admin.store, {
    groupId: sampleId,
    members: students.map(({ id, name }, i) => ({ id, displayName: name, label: i + 1 })),
  });
  state.picker.current = students[0].id;
  state.picker.drawn = [students[0].id];
  state.groups.teams = [
    { name: "A", members: students.slice(0, 10) },
    { name: "B", members: students.slice(10) },
  ];
  state.game.teams = state.groups.teams;
  state.timer.sound = false;
  const cabinets = initialState();
  const file = {
    ...createBackup(state, cabinets),
    version: 3,
    classroom: JSON.parse(await admin.exportBackup()),
  };
  const migrated = parseBackup(JSON.stringify(file));
  const { records } = reviewBackup(JSON.parse(migrated.classroom!));
  const value = (kind: string) => records.find((row) => row.target.kind === kind)?.value;
  assert.partialDeepStrictEqual(value("draw"), { winnerId: students[0].id });
  assert.partialDeepStrictEqual(value("division"), { status: "realized" });
  assert.partialDeepStrictEqual(value("game"), { data: state.game });
  assert.partialDeepStrictEqual(value("timer"), { settings: { sound: false } });
  assert.partialDeepStrictEqual(value("cabinet"), { machine: cabinets.machines[0] });
  delete state.sources.losik;
  assert.throws(() => parseBackup(JSON.stringify(file)), /bez osobnych list/);
});

test("restoring an overdue interval skips phases elapsed before export", async (t) => {
  const admin = await createTestContext(t).open();
  const file = JSON.parse(await admin.exportBackup());
  const timer = {
    status: "running",
    settings: { mode: "interval", workMs: 7000, restMs: 3000, count: 3, sound: true },
    round: 1,
    phase: "work",
    deadlineMs: 7000,
  };
  file.records.find((row: { target: { kind: string } }) => row.target.kind === "timer").value =
    timer;
  const rebased = restoredClassroom(JSON.stringify(file), 15000, 100000);
  const { records } = reviewBackup(JSON.parse(rebased));
  assert.deepEqual(records.find((row) => row.target.kind === "timer")?.value, {
    ...timer,
    round: 2,
    deadlineMs: 102000,
  });
});
