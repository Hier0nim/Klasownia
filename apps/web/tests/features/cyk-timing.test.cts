const assert = require("node:assert/strict");
const test = require("node:test");

test("minutes and seconds combine into the intended duration", async () => {
  const { phaseSeconds } = await import("../../src/features/cyk/timing.ts");
  assert.equal(phaseSeconds({ work: 5, workSeconds: 0 }, "work"), 300);
  assert.equal(phaseSeconds({ work: 1, workSeconds: 30 }, "work"), 90);
  assert.equal(phaseSeconds({ rest: 0, restSeconds: 20 }, "rest"), 20);
});

test("last five seconds animate only while the clock runs, then keep a finished state", async () => {
  const { timerFeedback } = await import("../../src/features/cyk/timing.ts");
  assert.equal(timerFeedback({ phase: "rest", clock: { ends: 100 } }, 6), "rest");
  assert.equal(timerFeedback({ phase: "work", clock: { ends: 100 } }, 5), "ending");
  assert.equal(timerFeedback({ phase: "work", clock: { ends: 0 } }, 3), "ready");
  assert.equal(timerFeedback({ finished: true, clock: { ends: 0 } }, 0), "finished");
});

test("an interval resumed from storage catches up without extending the last work phase", async () => {
  const { updateTimer } = await import("../../src/features/cyk/timing.ts");
  const timer = {
    mode: "interval",
    work: 0,
    workSeconds: 30,
    rest: 0,
    restSeconds: 10,
    rounds: 2,
    round: 1,
    phase: "work",
    clock: { seconds: 30, left: 30, ends: 100000 },
  };
  assert.equal(updateTimer(timer, 115000), true);
  assert.deepEqual([timer.round, timer.phase, timer.clock.ends], [2, "work", 140000]);
  assert.equal(updateTimer(timer, 139999), false);
  assert.equal(updateTimer(timer, 140000), true);
  assert.deepEqual([timer.finished, timer.clock.left, timer.clock.ends], [true, 0, 0]);
});
