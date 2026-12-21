const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");
import type { CabinetState } from "../../../src/features/ocenomat/types.ts";
import type { Fixture } from "../../../src/app/workspace-schema.ts";
async function fixture() {
  const { initialWorkspace } = await import("../../../src/app/storage.ts");
  const state = initialWorkspace(true);
  const entry = state.classes[0];
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  state.sources.losik = roster;
  state.lockerSessions = {
    cabinet: {
      ...state.picker,
      roundId: "box",
      rosterKey: "losik",
      students: entry.students,
      served: [],
    },
  };
  state.activities = {
    gramy: {
      active: { id: "now", name: "" },
      saved: [
        {
          id: "previous",
          name: "Siatkówka",
          roster,
          archived: true,
          data: structuredClone(state.game),
        },
      ],
    },
  };
  return state;
}

/** Empty Ocenomat library, distinct from an uninitialized sample. */
const cabinets = { activeId: null, machines: [] };

/** Build a cabinet library by ID. @param {string[]} ids Set IDs. */
function cabinetLibrary(...ids: string[]): CabinetState {
  return {
    ...cabinets,
    activeId: ids[0] ?? null,
    machines: ids.map((id) => ({
      id,
      name: id,
      color: 2,
      demo: false,
      tasks: [],
      round: null,
    })),
  };
}

/** Keep the v1 input independent of today's defaults, encoder and restore path. */
function populatedSnapshot() {
  const first = { id: "p2", name: "Ada" };
  const second = { id: "p1", name: "Ada" };
  const students = [first, second, { id: "p3", name: "Jan" }];
  const roster = { classId: "demo", label: "8A", students, excluded: ["p3"] };
  const picker = { mode: "queue", drawn: [], queue: ["p1"], served: ["p2"], current: "" };
  const teams = [
    { name: "Sowy", members: [first] },
    { name: "Pusta", members: [] },
    { name: "Lisy", members: [second] },
  ];
  const groups = { mode: "count", count: 3, size: 2, teams, locked: ["p1"] };
  const match = {
    a: 2,
    b: 0,
    slot: 1,
    court: 1,
    score: [3, 2],
    started: true,
    done: false,
    teams: [teams[2], teams[0]],
    clock: { seconds: 240, left: 190, ends: 0 },
  };
  const game = {
    teams,
    matches: [match],
    courts: 1,
    duration: 30,
    minutes: 4,
    change: 1,
    score: true,
    stage: "paused",
    courtChoices: { 1: 0 },
  };
  const timer = {
    mode: "interval",
    work: 5,
    workSeconds: 0,
    rest: 1,
    restSeconds: 0,
    rounds: 3,
    round: 2,
    phase: "rest",
    clock: { seconds: 60, left: 30, ends: 0 },
  };
  const activities: Record<string, unknown> = {};
  const previous = {
    losik: { ...picker, queue: ["p2", "p1"], served: [] },
    sklady: { ...groups, locked: ["p2"] },
    gramy: { ...game, matches: [{ ...structuredClone(match), score: [1, 0] }] },
  };
  for (const [tool, data] of Object.entries(previous)) {
    activities[tool] = {
      active: { id: tool, name: "Dzisiaj" },
      saved: [{ id: "previous", name: "Wczoraj", roster, archived: true, data }],
    };
  }
  const workspace = {
    classes: [{ id: "demo", name: "8B", students, archived: true }],
    sources: { losik: roster, sklady: roster, gramy: roster },
    picker,
    groups,
    game,
    timer,
    activities,
    teamDestination: "gramy",
    lockerSessions: {
      cabinet: { ...picker, roundId: "box2", rosterKey: "losik", students: [first, second] },
    },
  };
  const ocenomat = cabinetLibrary("other", "cabinet");
  ocenomat.activeId = "cabinet";
  const cabinet = ocenomat.machines[1];
  cabinet.tasks = [
    { id: "t1", title: "A", url: "https://example.org/a" },
    { id: "t2", title: "B", url: "https://example.org/b" },
  ];
  cabinet.round = {
    number: 3,
    boxes: [
      { id: "box2", taskId: "t2", opened: true },
      { id: "box1", taskId: "t1", opened: false },
    ],
  };
  return { version: 1, workspace, ocenomat };
}

test("wrong fixture references, damaged locker queues and unknown backup versions are rejected", async () => {
  const { createBackup, parseBackup } = await import("../../../src/app/backup.ts");
  const { makeSchedule } = await import("../../../src/features/gramy/schedule.ts");
  const game = createBackup(await fixture(), cabinets);
  game.workspace.game.teams = [
    { name: "Sowy", members: [] },
    { name: "Lisy", members: [] },
  ];
  game.workspace.game.matches = makeSchedule(game.workspace.game);
  game.workspace.game.matches[0].a = game.workspace.game.teams.length;
  assert.throws(
    () => parseBackup(JSON.stringify(game)),
    /nieprawidłowe dane lekcji/,
    "match points to a nonexistent team",
  );
  const invalidQueue = createBackup(await fixture(), cabinets);
  assert.ok(invalidQueue.workspace.lockerSessions);
  Object.assign(invalidQueue.workspace.lockerSessions.cabinet, { queue: {} });
  assert.throws(() => parseBackup(JSON.stringify(invalidQueue)), /nieprawidłowe dane lekcji/);
  const unsupported = { ...createBackup(await fixture(), cabinets), version: 2 };
  assert.throws(() => parseBackup(JSON.stringify(unsupported)), /Nieobsługiwana wersja kopii/);
});

test("running timer and match clocks resume from the same backup instant", async () => {
  const { parseBackup } = await import("../../../src/app/backup.ts");
  const data = { format: "klasownia", savedAt: "2024-01-01T10:00:00Z", ...populatedSnapshot() };
  data.workspace.timer.clock.ends = Date.parse(data.savedAt) + 30_000;
  data.workspace.game.stage = "live";
  data.workspace.game.matches[0].clock.ends = Date.parse(data.savedAt) + 190_000;
  const { resumeBackupClocks } = await import("../../../src/app/backup.ts");
  const parsed = parseBackup(JSON.stringify(data));
  const start = Date.now();
  const state = resumeBackupClocks(parsed.workspace, parsed.savedAt);
  assert.ok(state);
  const end = state.timer.clock.ends;
  assert.ok(end >= start + 30_000 && end <= Date.now() + 30_000);
  assert.equal(state.game.matches[0].clock.ends, end + 160_000);
  assert.equal(state.activities?.gramy?.saved[0].data.matches[0].clock.ends, 0);
});

test("backups reject started fixtures that compete for a team or court", async () => {
  const { createBackup, parseBackup } = await import("../../../src/app/backup.ts");
  for (const [a, court] of [
    [2, 1],
    [0, 2],
  ]) {
    const state = await fixture();
    const game = state.game;
    game.stage = "live";
    game.teams = ["A", "B", "C", "D"].map((name) => ({ name, members: [] }));
    game.courts = 2;
    const match: Fixture = {
      a: 0,
      b: 1,
      slot: 1,
      court: 1,
      score: [0, 0],
      done: false,
      started: true,
      clock: { seconds: 240, left: 190, ends: 0 },
    };
    game.matches = [match, { ...match, a, b: 3, court }];
    assert.throws(
      () => parseBackup(JSON.stringify(createBackup(state, cabinets))),
      /sprzeczne przydziały/,
    );
    assert.ok(state.activities?.gramy);
    state.activities.gramy.saved[0].data = game;
    state.game = { ...game, stage: "setup", matches: [] };
    assert.throws(
      () => parseBackup(JSON.stringify(createBackup(state, cabinets))),
      /sprzeczne przydziały/,
    );
  }
});
