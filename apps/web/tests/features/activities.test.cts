const assert = require("node:assert/strict");
const test = require("node:test");

test("switching activities preserves independent progress and serialized rosters", async () => {
  const { activityRecord, activateActivity } =
    await import("../../src/features/activities/model.ts");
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
  const { copyDivision } = await import("../../src/features/activities/model.ts");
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
  const { gameDraft } = await import("../../src/features/activities/model.ts");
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

const linked = { classId: "7b", label: "", students: [], excluded: [] };
const stale = { ...linked, label: "6B", students: [{ id: "old", name: "Ada" }] };
for (const [scenario, tool, active, saved, expected] of [
  ["ID-only active draw", "losik", { roster: linked }, [], "populate"],
  ["ID-only saved division", "sklady", {}, [{ roster: linked }], "populate"],
  ["named unrelated draw", "losik", { name: "Quiz" }, [], "create"],
  [
    "archived division and unrelated teams",
    "sklady",
    { teams: [{ name: "A", members: [] }] },
    [{ roster: stale, archived: true }],
    "create",
  ],
  ["saved stale draw", "losik", {}, [{ roster: stale }], "library"],
  ["named linked setup", "gramy", { name: "Cup", roster: linked }, [], "library"],
  ["ID-only game", "gramy", { roster: linked }, [], "create"],
  ["saved finished game", "gramy", {}, [{ roster: stale, stage: "finished" }], "create"],
  [
    "finished game and saved paused game",
    "gramy",
    { roster: stale, stage: "finished" },
    [{ roster: stale, stage: "paused" }],
    "library",
  ],
]) {
  test(`class launch chooses ${expected} for ${scenario}`, async () => {
    const { initialWorkspace } = await import("../../src/app/storage.ts");
    const { classLaunch, activityIndex, activityRecord } =
      await import("../../src/features/activities/model.ts");
    const state = initialWorkspace(false);
    const index = activityIndex(state, tool);
    const { name = "", roster, ...changes } = active;
    index.active.name = name;
    if (roster) state.sources[tool] = roster;
    const data = activityRecord(state, tool).data;
    index.saved = saved.map(({ roster, archived, stage }) => ({
      id: "past",
      name: "",
      roster,
      archived,
      data: { ...data, stage },
    }));
    Object.assign(data, changes);
    const before = structuredClone(state);
    assert.equal(classLaunch(state, tool, "7b"), expected);
    assert.deepEqual(state, before);
  });
}

const regular = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Ada" },
];
const oldRoster = {
  classId: "*",
  label: "7A",
  students: [...regular, { id: "guest", name: "Jan", temporary: true }],
  excluded: ["b"],
};
const oneOff = { ...oldRoster, classId: "" };
const cleanList = { classId: "", label: "7A", students: regular, excluded: [] };
const currentClass = { id: "*", name: "8A", students: [{ id: "b", name: "Iga" }] };
const otherClass = { id: "class:*", name: "8B", students: [{ id: "z", name: "Jan" }] };
const activeClasses = [currentClass, otherClass];
const retiredClasses = [{ ...currentClass, archived: true }];
const currentRoster = { classId: "*", label: "8A", students: currentClass.students, excluded: [] };
const otherRoster = {
  classId: "class:*",
  label: "8B",
  students: otherClass.students,
  excluded: [],
};

for (const [scenario, classes, previous, filter, expected] of [
  ["all refreshes the previous class", activeClasses, oldRoster, undefined, currentRoster],
  ["all detaches a retired class", retiredClasses, oldRoster, undefined, cleanList],
  ["all detaches a missing class", [], oldRoster, undefined, cleanList],
  ["all keeps a one-off list", activeClasses, oneOff, undefined, cleanList],
  ["all starts blank without a roster", activeClasses, undefined, undefined, undefined],
  ["unassigned keeps a one-off list", activeClasses, oneOff, "", cleanList],
  ["unassigned skips a linked roster", activeClasses, oldRoster, "", undefined],
  ["unassigned skips a retired class", retiredClasses, oldRoster, "", undefined],
  ["an explicit retired class starts blank", retiredClasses, oldRoster, "*", undefined],
  ["an explicit missing class starts blank", [], oldRoster, "*", undefined],
  ["the same explicit class refreshes", activeClasses, oldRoster, "*", currentRoster],
  ["a literal star selects a class", activeClasses, oneOff, "*", currentRoster],
  ["a prefixed ID selects a different class", activeClasses, oldRoster, "class:*", otherRoster],
]) {
  test(`new lesson: ${scenario}`, async () => {
    const { newLessonRoster } = await import("../../src/features/activities/model.ts");
    const inputs = structuredClone({ classes, previous });
    const roster = newLessonRoster(inputs.classes, inputs.previous, filter);
    assert.deepEqual(roster, expected);
    if (roster) {
      roster.students[0].name = "Changed";
      roster.excluded.push("a");
    }
    assert.deepEqual(inputs, { classes, previous });
  });
}
