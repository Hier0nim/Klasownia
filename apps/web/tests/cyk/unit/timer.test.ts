import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceTimer,
  createRunningTimer,
  extendTimer,
  nextPhase,
  pauseTimer,
  restartTimer,
  resumeTimer,
  stopTimer,
  withSound,
} from "../../../src/features/cyk/domain.ts";
import { draftFromSettings, parseDraft } from "../../../src/features/cyk/draft.ts";
import type { TimerRecord, TimerSettings } from "../../../src/storage/index.ts";
import { parseTimerValue } from "../../../src/classroom/records.ts";
import { ValidationError } from "../../../src/storage/errors.ts";

const single: TimerSettings = {
  mode: "single",
  workMs: 1000,
  restMs: 0,
  count: 1,
  sound: true,
};

test("a saved timer cannot rest in single mode or after the last interval", () => {
  const timer = { status: "running", phase: "work", round: 1, deadlineMs: 1000 };
  const settings = { ...single, restMs: 30_000 };
  assert.throws(
    () => parseTimerValue({ ...timer, phase: "rest", settings }, "timer"),
    ValidationError,
  );
  assert.throws(
    () =>
      parseTimerValue(
        {
          ...timer,
          phase: "rest",
          round: 2,
          settings: { ...settings, mode: "interval", count: 2 },
        },
        "timer",
      ),
    ValidationError,
  );
});

const interval: TimerSettings = {
  mode: "interval",
  workMs: 1000,
  restMs: 500,
  count: 2,
  sound: true,
};

function running(settings: TimerSettings, now = 0): TimerRecord {
  return createRunningTimer(settings, now);
}

test("single timer finishes at the exact UTC deadline and stays finished afterwards", () => {
  const timer = running(single, 10_000);
  assert.deepEqual(timer, {
    status: "running",
    settings: single,
    phase: "work",
    round: 1,
    deadlineMs: 11_000,
  });

  const before = advanceTimer(timer, 10_999, true);
  assert.equal(before.timer, timer);
  assert.equal(before.transitions, 0);
  assert.equal(before.sound, false);

  const boundary = advanceTimer(timer, 11_000, true);
  assert.deepEqual(boundary.timer, { status: "finished", settings: single });
  assert.equal(boundary.transitions, 1);
  assert.equal(boundary.sound, true);

  const after = advanceTimer(boundary.timer, 20_000, true);
  assert.deepEqual(after.timer, boundary.timer);
  assert.equal(after.transitions, 0);
  assert.equal(after.sound, false);
});

test("interval timer has work and rest phases with no trailing rest", () => {
  assert.deepEqual(nextPhase(interval, "work", 1), { phase: "rest", round: 1 });
  assert.deepEqual(nextPhase(interval, "rest", 1), { phase: "work", round: 2 });
  assert.equal(nextPhase(interval, "work", 2), null);

  let timer = running(interval, 0);
  assert.equal(timer.status, "running");
  assert.equal(timer.deadlineMs, 1000);

  const workEnd = advanceTimer(timer, 1000, false);
  assert.deepEqual(workEnd.timer, {
    status: "running",
    settings: interval,
    phase: "rest",
    round: 1,
    deadlineMs: 1500,
  });
  assert.equal(workEnd.transitions, 1);
  assert.equal(workEnd.sound, false);

  timer = workEnd.timer;
  const restEnd = advanceTimer(timer, 1500, false);
  assert.deepEqual(restEnd.timer, {
    status: "running",
    settings: interval,
    phase: "work",
    round: 2,
    deadlineMs: 2500,
  });
  assert.equal(restEnd.transitions, 1);

  timer = restEnd.timer;
  const done = advanceTimer(timer, 2500, true);
  assert.deepEqual(done.timer, { status: "finished", settings: interval });
  assert.equal(done.transitions, 1);
  assert.equal(done.sound, true);
});

test("interval without rest advances work rounds without a rest phase", () => {
  const noRest: TimerSettings = { ...interval, restMs: 0, count: 3 };
  assert.deepEqual(nextPhase(noRest, "work", 1), { phase: "work", round: 2 });
  assert.deepEqual(nextPhase(noRest, "work", 2), { phase: "work", round: 3 });
  assert.equal(nextPhase(noRest, "work", 3), null);
  const advanced = advanceTimer(running(noRest, 0), 2000, true);
  assert.deepEqual(advanced.timer, {
    status: "running",
    settings: noRest,
    phase: "work",
    round: 3,
    deadlineMs: 3000,
  });
  assert.equal(advanced.transitions, 2);
  assert.equal(advanced.sound, false);
});

test("catch-up after suspension skips missed phases deterministically and does not replay sound", () => {
  const settings: TimerSettings = {
    mode: "interval",
    workMs: 1000,
    restMs: 500,
    count: 3,
    sound: true,
  };
  const timer = running(settings, 0);
  // Sequence: work1 0-1000, rest1 1000-1500, work2 1500-2500, rest2 2500-3000, work3 3000-4000.
  const caught = advanceTimer(timer, 3200, true);
  assert.deepEqual(caught.timer, {
    status: "running",
    settings,
    phase: "work",
    round: 3,
    deadlineMs: 4000,
  });
  assert.equal(caught.transitions, 4);
  assert.equal(caught.sound, false);

  const skippedAll = advanceTimer(timer, 5000, true);
  assert.deepEqual(skippedAll.timer, { status: "finished", settings });
  assert.equal(skippedAll.transitions, 5);
  assert.equal(skippedAll.sound, false);

  const missedSingle = advanceTimer(timer, 1100, true);
  assert.equal(missedSingle.transitions, 1);
  assert.equal(missedSingle.sound, true);
  const hidden = advanceTimer(timer, 1100, false);
  assert.equal(hidden.transitions, 1);
  assert.equal(hidden.sound, false);
});

test("pause, resume, extend, restart and stop preserve the documented clock data", () => {
  const timer = running(single, 10_000);
  const paused = pauseTimer(timer, 10_400);
  assert.deepEqual(paused, {
    status: "paused",
    settings: single,
    phase: "work",
    round: 1,
    remainingMs: 600,
  });
  const resumed = resumeTimer(paused, 20_000);
  assert.deepEqual(resumed, {
    status: "running",
    settings: single,
    phase: "work",
    round: 1,
    deadlineMs: 20_600,
  });

  const extendedRunning = extendTimer(timer, 60_000);
  assert.equal(extendedRunning.status, "running");
  if (extendedRunning.status === "running") {
    assert.equal(
      extendedRunning.deadlineMs,
      timer.status === "running" ? timer.deadlineMs + 60_000 : 0,
    );
  }
  const extendedPaused = extendTimer(paused, 60_000);
  assert.equal(extendedPaused.status, "paused");
  if (extendedPaused.status === "paused") {
    assert.equal(extendedPaused.remainingMs, 60_600);
  }

  const restarted = restartTimer({ status: "finished", settings: interval }, 50_000);
  assert.deepEqual(restarted, {
    status: "running",
    settings: interval,
    phase: "work",
    round: 1,
    deadlineMs: 51_000,
  });
  assert.deepEqual(stopTimer(restarted), { status: "stopped", settings: interval });

  const changed = withSound(timer, false);
  assert.deepEqual(changed, {
    status: "running",
    settings: { ...single, sound: false },
    phase: "work",
    round: 1,
    deadlineMs: 11_000,
  });

  const pausedAtBoundary = pauseTimer(timer, 11_000);
  assert.deepEqual(pausedAtBoundary, { status: "finished", settings: single });
});

test("draft parsing keeps interval values and rejects invalid bounds", () => {
  const valid = parseDraft({
    mode: "interval",
    workMinutes: "25",
    restMinutes: "5",
    count: "4",
    sound: true,
  });
  assert.deepEqual(valid, {
    ok: true,
    settings: {
      mode: "interval",
      workMs: 25 * 60_000,
      restMs: 5 * 60_000,
      count: 4,
      sound: true,
    },
  });
  const single = parseDraft({
    mode: "single",
    workMinutes: "1",
    restMinutes: "bad",
    count: "bad",
    sound: false,
  });
  assert.deepEqual(single, {
    ok: true,
    settings: {
      mode: "single",
      workMs: 60_000,
      restMs: 0,
      count: 1,
      sound: false,
    },
  });
  const emptyRest = parseDraft({
    mode: "interval",
    workMinutes: "2",
    restMinutes: "",
    count: "2",
    sound: false,
  });
  assert.equal(emptyRest.ok, true);
  if (emptyRest.ok) {
    assert.equal(emptyRest.settings.restMs, 0);
  }
  const invalid = parseDraft({
    mode: "interval",
    workMinutes: "0",
    restMinutes: "-1",
    count: "0",
    sound: false,
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.errors.workMinutes);
    assert.ok(invalid.errors.restMinutes);
    assert.ok(invalid.errors.count);
  }
  const minuteInterval: TimerSettings = {
    mode: "interval",
    workMs: 2 * 60_000,
    restMs: 60_000,
    count: 2,
    sound: true,
  };
  const roundTrip = draftFromSettings(minuteInterval);
  assert.deepEqual(parseDraft(roundTrip), { ok: true, settings: minuteInterval });
});

test("UTC additions fail safely instead of exceeding safe integer range", () => {
  const nearMax = Number.MAX_SAFE_INTEGER - 10;
  const single: TimerSettings = {
    mode: "single",
    workMs: 60_000,
    restMs: 0,
    count: 1,
    sound: false,
  };
  assert.throws(() => createRunningTimer(single, nearMax), RangeError);
  const running: TimerRecord = {
    status: "running",
    settings: single,
    phase: "work",
    round: 1,
    deadlineMs: nearMax,
  };
  assert.throws(() => extendTimer(running, 60_000), RangeError);
  const paused: TimerRecord = {
    status: "paused",
    settings: single,
    phase: "work",
    round: 1,
    remainingMs: Number.MAX_SAFE_INTEGER,
  };
  assert.throws(() => extendTimer(paused, 1), RangeError);
  assert.throws(() => resumeTimer(paused, 1), RangeError);

  const interval: TimerSettings = {
    mode: "interval",
    workMs: 1000,
    restMs: 1000,
    count: 2,
    sound: false,
  };
  const phaseCatchUp: TimerRecord = {
    status: "running",
    settings: interval,
    phase: "work",
    round: 1,
    deadlineMs: Number.MAX_SAFE_INTEGER - 10,
  };
  assert.throws(() => advanceTimer(phaseCatchUp, Number.MAX_SAFE_INTEGER, false), RangeError);
});
