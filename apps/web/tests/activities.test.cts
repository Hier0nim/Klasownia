const assert = require("node:assert/strict");
const test = require("node:test");

test("switching activities preserves independent progress and serialized rosters", async () => {
  const { activityRecord, activateActivity } = await import("../src/features/activities/model.ts");
  const state = {
    sources: { losik: { label: "7A", students: [{ id: "a" }, { id: "b" }] } },
    picker: { queue: ["b"], served: ["a"] },
  };
  activateActivity(state, "losik", { id: "7b", name: "7B", data: { queue: [], served: [] } }, true);
  assert.deepEqual(state.picker.queue, []);
  assert.equal(state.sources.losik, undefined);
  state.picker.queue.push("c");
  const saved = JSON.parse(JSON.stringify(state));
  activateActivity(saved, "losik", activityRecord(saved, "losik", "initial"), true);
  assert.deepEqual(saved.picker, { queue: ["b"], served: ["a"] });
  assert.equal(saved.sources.losik.label, "7A");
  assert.deepEqual(activityRecord(saved, "losik", "7b").data.queue, ["c"]);
});

test("a copied division owns its roster, assignments and pinned places", async () => {
  const { copyDivision } = await import("../src/features/activities/model.ts");
  const original = {
    id: "monday",
    name: "7B",
    roster: { students: [{ id: "a" }], excluded: [] },
    data: { teams: [{ name: "Sowy", members: [{ id: "a" }] }], locked: ["a"] },
  };
  const copy = copyDivision(original, "friday", "Piątek");
  copy.roster.excluded.push("a");
  copy.data.teams[0].members.pop();
  copy.data.locked.pop();
  assert.equal(original.data.teams[0].members.length, 1);
  assert.deepEqual(original.data.locked, ["a"]);
  assert.deepEqual(original.roster.excluded, []);
  assert.equal(copy.id, "friday");
});

test("returning teams can populate only the originating setup draft", async () => {
  const { gameDraft } = await import("../src/features/activities/model.ts");
  const state = {
    game: { stage: "setup" },
    sources: {},
    activities: { gramy: { active: { id: "lesson" }, saved: [] } },
  };
  assert.equal(gameDraft(state, "lesson").data, state.game);
  assert.equal(gameDraft(state, "another"), null);
  for (const stage of ["live", "paused", "finished"]) {
    state.game.stage = stage;
    assert.equal(gameDraft(state, "lesson"), null);
  }
});
