import assert from "node:assert/strict";
import test from "node:test";
import { decodeTimer, encodeTimer } from "../../../src/app/timer-record.ts";
import type { Timer } from "../../../src/app/workspace-schema.ts";
import { parseTimerValue } from "../../../src/classroom/records.ts";
import type { TimerRecord } from "../../../src/storage/index.ts";

function defaultTimer(overrides: Partial<Timer> = {}): Timer {
  return {
    mode: "single",
    work: 5,
    workSeconds: 0,
    rest: 1,
    restSeconds: 0,
    rounds: 3,
    round: 1,
    phase: "work",
    clock: { seconds: 300, left: 300, ends: 0 },
    ...overrides,
  };
}

function valid(record: TimerRecord): TimerRecord {
  assert.deepEqual(parseTimerValue(record, "timer"), record);
  return record;
}

test("the main UI default timer maps to the default durable timer", () => {
  const record = encodeTimer(defaultTimer());
  assert.deepEqual(record, {
    status: "stopped",
    settings: { mode: "single", workMs: 300_000, restMs: 60_000, count: 3, sound: true },
  });
  assert.deepEqual(decodeTimer(record, 1_000), {
    mode: "single",
    work: 5,
    workSeconds: 0,
    rest: 1,
    restSeconds: 0,
    rounds: 3,
    round: 1,
    phase: "work",
    clock: { seconds: 300, left: 300, ends: 0 },
    sound: true,
    finished: false,
  });
});

test("interval settings, phase and paused remainder survive a round trip", () => {
  const timer = defaultTimer({
    mode: "interval",
    work: 1,
    workSeconds: 30,
    rest: 0,
    restSeconds: 45,
    rounds: 3,
    round: 2,
    phase: "rest",
    clock: { seconds: 45, left: 45, ends: 0 },
    sound: false,
  });
  const record = valid(encodeTimer(timer));
  assert.deepEqual(record, {
    status: "paused",
    settings: { mode: "interval", workMs: 90_000, restMs: 45_000, count: 3, sound: false },
    phase: "rest",
    round: 2,
    remainingMs: 45_000,
  });
  assert.deepEqual(decodeTimer(record), { ...timer, finished: false });
  assert.deepEqual(encodeTimer(decodeTimer(record)), record);
});

test("pausing a countdown keeps its remaining seconds and resume shape", () => {
  const paused = defaultTimer({
    work: 0,
    workSeconds: 30,
    clock: { seconds: 30, left: 28, ends: 0 },
    finished: false,
  });
  const record = encodeTimer(paused);
  assert.deepEqual(record, {
    status: "paused",
    settings: { mode: "single", workMs: 30_000, restMs: 60_000, count: 3, sound: true },
    phase: "work",
    round: 1,
    remainingMs: 28_000,
  });
  const decoded = decodeTimer(record);
  assert.deepEqual(decoded.clock, { seconds: 30, left: 28, ends: 0 });
  assert.deepEqual(encodeTimer(decoded), record);
});

test("extensions survive in running, paused and idle timer records", () => {
  const running = defaultTimer({
    work: 1,
    workSeconds: 30,
    clock: { seconds: 100, left: 90, ends: 1_100_000 },
    sound: false,
  });
  const runningRecord = encodeTimer(running);
  assert.deepEqual(runningRecord, {
    status: "running",
    settings: { mode: "single", workMs: 90_000, restMs: 60_000, count: 3, sound: false },
    phase: "work",
    round: 1,
    deadlineMs: 1_100_000,
  });
  const decodedRunning = decodeTimer(runningRecord, 1_005_000);
  assert.equal(decodedRunning.clock.ends, 1_100_000);
  assert.equal(decodedRunning.clock.left, 90);
  assert.equal(decodedRunning.clock.seconds, 95);
  assert.deepEqual(encodeTimer(decodedRunning), runningRecord);

  const pausedAfterExtension = defaultTimer({
    work: 0,
    workSeconds: 30,
    clock: { seconds: 38, left: 38, ends: 0 },
    finished: false,
  });
  const pausedRecord = encodeTimer(pausedAfterExtension);
  assert.equal(pausedRecord.status, "paused");
  if (pausedRecord.status === "paused") assert.equal(pausedRecord.remainingMs, 38_000);
  assert.deepEqual(encodeTimer(decodeTimer(pausedRecord, 2_000_000)), pausedRecord);

  const idleExtended = defaultTimer({
    work: 1,
    clock: { seconds: 120, left: 120, ends: 0 },
  });
  const idleRecord = encodeTimer(idleExtended);
  assert.equal(idleRecord.status, "paused");
  if (idleRecord.status === "paused") assert.equal(idleRecord.remainingMs, 120_000);
  assert.deepEqual(encodeTimer(decodeTimer(idleRecord)), idleRecord);
});

test("a running record advances while closed without changing before its deadline", () => {
  const record: TimerRecord = valid({
    status: "running",
    settings: { mode: "interval", workMs: 2_000, restMs: 1_000, count: 3, sound: true },
    phase: "work",
    round: 1,
    deadlineMs: 2_000,
  });
  for (const now of [0, 1_500, 1_999]) {
    const decoded = decodeTimer(record, now);
    assert.equal(decoded.clock.ends, 2_000);
    assert.deepEqual(encodeTimer(decoded), record);
  }

  const inRest = decodeTimer(record, 5_500);
  assert.equal(inRest.phase, "rest");
  assert.equal(inRest.round, 2);
  assert.deepEqual(inRest.clock, { seconds: 1, left: 1, ends: 6_000 });
  assert.deepEqual(encodeTimer(inRest), {
    ...record,
    phase: "rest",
    round: 2,
    deadlineMs: 6_000,
  });

  const finished = decodeTimer(record, 8_000);
  assert.equal(finished.finished, true);
  assert.equal(finished.round, 3);
  assert.equal(finished.phase, "work");
  assert.deepEqual(finished.clock, { seconds: 2, left: 0, ends: 0 });
  assert.deepEqual(encodeTimer(finished), {
    status: "finished",
    settings: record.settings,
  });
});

test("a single countdown expires to finished while closed", () => {
  const record: TimerRecord = valid({
    status: "running",
    settings: { mode: "single", workMs: 60_000, restMs: 0, count: 1, sound: false },
    phase: "work",
    round: 1,
    deadlineMs: 1_000_000,
  });
  const finished = decodeTimer(record, 1_000_000);
  assert.equal(finished.finished, true);
  assert.deepEqual(finished.clock, { seconds: 60, left: 0, ends: 0 });
  assert.deepEqual(encodeTimer(finished), {
    status: "finished",
    settings: record.settings,
  });

  const withHiddenDefaults: TimerRecord = {
    status: "running",
    settings: { mode: "single", workMs: 60_000, restMs: 60_000, count: 3, sound: true },
    phase: "work",
    round: 1,
    deadlineMs: 1_000_000,
  };
  const finishedSingle = decodeTimer(withHiddenDefaults, 1_000_000);
  assert.equal(finishedSingle.finished, true);
  assert.equal(finishedSingle.round, 1);
  assert.equal(finishedSingle.phase, "work");
  assert.deepEqual(encodeTimer(finishedSingle), {
    status: "finished",
    settings: withHiddenDefaults.settings,
  });
});

test("sound defaults to on and finished activity encodes as finished", () => {
  const timer = defaultTimer({ work: 0, workSeconds: 5 });
  const started = encodeTimer({
    ...timer,
    clock: { seconds: 5, left: 5, ends: 50_000 },
  });
  assert.equal(started.settings.sound, true);
  const finished = encodeTimer({
    ...timer,
    finished: true,
    clock: { seconds: 5, left: 0, ends: 0 },
  });
  assert.deepEqual(finished, {
    status: "finished",
    settings: { mode: "single", workMs: 5_000, restMs: 60_000, count: 3, sound: true },
  });
});
