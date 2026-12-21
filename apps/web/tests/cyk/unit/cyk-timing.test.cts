import type { Timer } from "../../../src/app/workspace-schema.ts";

const assert: typeof import("node:assert/strict") = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");

function timer(overrides: Partial<Timer> = {}): Timer {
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

test("minutes and seconds combine into the intended duration", async () => {
  const { phaseSeconds } = await import("../../../src/features/cyk/timing.ts");
  assert.equal(phaseSeconds(timer({ work: 5, workSeconds: 0 }), "work"), 300);
  assert.equal(phaseSeconds(timer({ work: 1, workSeconds: 30 }), "work"), 90);
  assert.equal(phaseSeconds(timer({ rest: 0, restSeconds: 20 }), "rest"), 20);
});

test("last five seconds animate only while the clock runs, then keep a finished state", async () => {
  const { timerFeedback } = await import("../../../src/features/cyk/timing.ts");
  const running = { seconds: 100, left: 100, ends: 100 };
  assert.equal(timerFeedback(timer({ phase: "rest", clock: running }), 6), "rest");
  assert.equal(timerFeedback(timer({ phase: "work", clock: running }), 5), "ending");
  assert.equal(
    timerFeedback(timer({ phase: "work", clock: { seconds: 0, left: 0, ends: 0 } }), 3),
    "ready",
  );
  assert.equal(
    timerFeedback(timer({ finished: true, clock: { seconds: 0, left: 0, ends: 0 } }), 0),
    "finished",
  );
});

test("an interval resumed from storage catches up without extending the last work phase", async () => {
  const { updateTimer } = await import("../../../src/features/cyk/timing.ts");
  const activeTimer = timer({
    mode: "interval",
    work: 0,
    workSeconds: 30,
    rest: 0,
    restSeconds: 10,
    rounds: 2,
    round: 1,
    phase: "work",
    clock: { seconds: 30, left: 30, ends: 100000 },
  });
  assert.equal(updateTimer(activeTimer, 115000), true);
  assert.deepEqual(
    [activeTimer.round, activeTimer.phase, activeTimer.clock.ends],
    [2, "work", 140000],
  );
  assert.equal(updateTimer(activeTimer, 139999), false);
  assert.equal(updateTimer(activeTimer, 140000), true);
  assert.deepEqual(
    [activeTimer.finished, activeTimer.clock.left, activeTimer.clock.ends],
    [true, 0, 0],
  );
});
