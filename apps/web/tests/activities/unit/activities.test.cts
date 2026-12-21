import type { Activity, ActivityTool } from "../../../src/features/activities/model.ts";
import type {
  Picker,
  Roster,
  SavedClass,
  Student,
  Team,
  Tournament,
} from "../../../src/app/workspace-schema.ts";

const assert: typeof import("node:assert/strict") = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");

test("switching activities preserves independent progress and serialized rosters", async () => {
  const { activityRecord, activateActivity } =
    await import("../../../src/features/activities/model.ts");
  const { initialWorkspace } = await import("../../../src/app/storage.ts");
  const { workspaceSchema } = await import("../../../src/app/workspace-schema.ts");
  const { parse } = await import("valibot");
  const state = initialWorkspace(false);
  state.sources.losik = {
    classId: "7a",
    label: "7A",
    students: [
      { id: "a", name: "Ada" },
      { id: "b", name: "Borys" },
    ],
    excluded: [],
  };
  state.picker = { ...state.picker, queue: ["b"], served: ["a"] };
  const nextPicker: Picker = { ...state.picker, queue: [], served: [] };
  activateActivity(state, "losik", { id: "7b", name: "7B", data: nextPicker }, true);
  assert.deepEqual<string[]>(state.picker.queue, []);
  assert.equal(state.sources.losik, undefined);
  state.picker.queue.push("c");
  const serialized: unknown = JSON.parse(JSON.stringify(state));
  const saved = parse(workspaceSchema, serialized);
  const initial = activityRecord(saved, "losik", "initial");
  assert.ok(initial);
  activateActivity(saved, "losik", initial, true);
  assert.deepEqual(saved.picker, {
    mode: "single",
    drawn: [],
    queue: ["b"],
    served: ["a"],
    current: "",
  });
  assert.equal(saved.sources.losik.label, "7A");
  const current = activityRecord(saved, "losik", "7b");
  assert.ok(current);
  assert.deepEqual(current.data.queue, ["c"]);
});

test("a copied division owns its roster, assignments and pinned places", async () => {
  const { copyDivision } = await import("../../../src/features/activities/model.ts");
  const original = {
    id: "monday",
    name: "7B",
    roster: {
      classId: "7b",
      label: "7B",
      students: [{ id: "a", name: "Ada" }],
      excluded: [],
    },
    data: {
      mode: "size",
      size: 1,
      count: 1,
      teams: [{ name: "Sowy", color: 0, members: [{ id: "a", name: "Ada" }] }],
      locked: ["a"],
    },
  } satisfies Activity<"sklady">;
  const copy = copyDivision(original, "friday", "Piątek");
  assert.ok(copy.roster);
  copy.roster.excluded.push("a");
  copy.data.teams[0].members.pop();
  copy.data.locked.pop();
  assert.equal(original.data.teams[0].members.length, 1);
  assert.deepEqual(original.data.locked, ["a"]);
  assert.deepEqual(original.roster.excluded, []);
  assert.equal(copy.id, "friday");
});

test("returning teams can populate only the originating setup draft", async () => {
  const { gameDraft } = await import("../../../src/features/activities/model.ts");
  const { initialWorkspace } = await import("../../../src/app/storage.ts");
  const state = initialWorkspace(false);
  state.activities = { gramy: { active: { id: "lesson", name: "" }, saved: [] } };
  const draft = gameDraft(state, "lesson");
  assert.ok(draft);
  assert.equal(draft.data, state.game);
  assert.equal(gameDraft(state, "another"), null);
  for (const stage of ["live", "paused", "finished"] as const) {
    state.game.stage = stage;
    assert.equal(gameDraft(state, "lesson"), null);
  }
});

const linked: Roster = { classId: "7b", label: "", students: [], excluded: [] };
const stale: Roster = { ...linked, label: "6B", students: [{ id: "old", name: "Ada" }] };
type LaunchActive = {
  name?: string;
  roster?: Roster;
  stage?: Tournament["stage"];
  teams?: Team[];
};
type LaunchSaved = {
  roster?: Roster;
  archived?: boolean;
  stage?: Tournament["stage"];
};
type LaunchExpected = "populate" | "create" | "library";
const launchCases: [string, ActivityTool, LaunchActive, LaunchSaved[], LaunchExpected][] = [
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
];
for (const [scenario, tool, active, saved, expected] of launchCases) {
  test(`class launch chooses ${expected} for ${scenario}`, async () => {
    const { initialWorkspace } = await import("../../../src/app/storage.ts");
    const { classLaunch, activityIndex, activityRecord } =
      await import("../../../src/features/activities/model.ts");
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
      data: stage === undefined ? { ...data } : { ...data, stage },
    }));
    Object.assign(data, changes);
    const before = structuredClone(state);
    assert.equal(classLaunch(state, tool, "7b"), expected);
    assert.deepEqual(state, before);
  });
}

const regular: Student[] = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Ada" },
];
const oldRoster: Roster = {
  classId: "*",
  label: "7A",
  students: [...regular, { id: "guest", name: "Jan", temporary: true }],
  excluded: ["b"],
};
const oneOff: Roster = { ...oldRoster, classId: "" };
const cleanList: Roster = { classId: "", label: "7A", students: regular, excluded: [] };
const currentClass: SavedClass = { id: "*", name: "8A", students: [{ id: "b", name: "Iga" }] };
const otherClass: SavedClass = { id: "class:*", name: "8B", students: [{ id: "z", name: "Jan" }] };
const activeClasses: SavedClass[] = [currentClass, otherClass];
const retiredClasses: SavedClass[] = [{ ...currentClass, archived: true }];
const currentRoster: Roster = {
  classId: "*",
  label: "8A",
  students: currentClass.students,
  excluded: [],
};
const otherRoster: Roster = {
  classId: "class:*",
  label: "8B",
  students: otherClass.students,
  excluded: [],
};
type NewLessonCase = [
  string,
  SavedClass[],
  Roster | undefined,
  string | undefined,
  Roster | undefined,
];
const newLessonCases: NewLessonCase[] = [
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
];
for (const [scenario, classes, previous, filter, expected] of newLessonCases) {
  test(`new lesson: ${scenario}`, async () => {
    const { newLessonRoster } = await import("../../../src/features/activities/model.ts");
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
