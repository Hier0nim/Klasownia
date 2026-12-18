const assert = require("node:assert/strict");
const test = require("node:test");

test("replay copies guests, absences and team identities but not the finished fixtures", async () => {
  const { replayDraft } = await import("../../src/features/gramy/draft.ts");
  const absent = { id: "a", name: "Ewa", absent: true };
  const guest = { id: "g", name: "Ewa", temporary: true };
  const roster = { classId: "class", label: "6A", students: [absent, guest], excluded: ["a"] };
  const teams = [
    { name: "Sowy", color: 3, members: [absent] },
    { name: "Lisy", color: 0, members: [guest] },
  ];
  const rules = { courts: 2, duration: 7, minutes: 9, change: 0, score: false };
  const previous = {
    id: "cup",
    name: "Puchar",
    roster,
    data: {
      ...rules,
      stage: "finished",
      teams,
      courtChoices: { 1: 0 },
      matches: [{ a: 0, b: 1, started: true, done: true, score: [5, 1] }],
    },
  };
  const original = structuredClone(previous);
  const replay = replayDraft(previous);
  assert.deepEqual(replay, {
    roster,
    data: { ...rules, stage: "setup", teams, matches: [], courtChoices: {} },
  });
  replay.roster.excluded.pop();
  replay.roster.students[1].name = "Ada";
  replay.data.teams[0].members[0].absent = false;
  assert.deepEqual(previous, original);
});

/** A linked game with an absent player, a guest and one empty team. */
function linkedGame() {
  const player = { id: "old", name: "Ewa", absent: true };
  const guest = { id: "guest", name: "Jan", temporary: true };
  return {
    sources: {
      gramy: { classId: "old-class", label: "6A", students: [player], excluded: [player.id] },
    },
    activities: { gramy: { active: { id: "cup", name: "6A" }, saved: [] } },
    game: {
      stage: "setup",
      teams: [
        { name: "Sowy", color: 3, members: [player, guest] },
        { name: "Lisy", color: 0, members: [] },
      ],
    },
  };
}

test("linking another class updates the class title and keeps copies independent", async () => {
  const { changeGameClass } = await import("../../src/features/gramy/draft.ts");
  const state = linkedGame();
  const entry = { id: "*", name: "6B", students: [{ id: "new", name: "Ewa" }] };
  changeGameClass(state, entry);
  assert.equal(state.activities.gramy.active.name, "6B");
  assert.deepEqual(
    state.game.teams.map((team) => team.members),
    [entry.students, []],
  );
  assert.deepEqual(state.sources.gramy.excluded, []);
  state.game.teams[0].members[0].name = "Ada";
  assert.equal(state.sources.gramy.students[0].name, "Ewa");
  state.sources.gramy.students[0].name = "Ala";
  assert.equal(entry.students[0].name, "Ewa");
});

test("detaching a class clears its automatic title without dropping absences or guests", async () => {
  const { changeGameClass } = await import("../../src/features/gramy/draft.ts");
  const state = linkedGame();
  const original = structuredClone(state.game);
  changeGameClass(state);
  assert.equal(state.sources.gramy, undefined);
  assert.equal(state.activities.gramy.active.name, "");
  assert.deepEqual(state.game, original);
});

test("assigning a class to a quick match leaves the two empty sides alone", async () => {
  const { changeGameClass, quickTeams } = await import("../../src/features/gramy/draft.ts");
  const state = linkedGame();
  state.game.teams = quickTeams();
  const original = structuredClone(state.game);
  changeGameClass(state, { id: "b", name: "6B", students: [{ id: "a", name: "Ada" }] });
  assert.equal(state.sources.gramy.classId, "b");
  assert.deepEqual(state.game, original);
});

for (const stage of ["live", "paused", "finished"]) {
  test(`class changes leave a ${stage} game untouched`, async () => {
    const { changeGameClass } = await import("../../src/features/gramy/draft.ts");
    const state = linkedGame();
    state.game.stage = stage;
    const original = structuredClone(state);
    changeGameClass(state, { id: "b", name: "6B", students: [{ id: "a", name: "Ada" }] });
    changeGameClass(state);
    assert.deepEqual(state, original);
  });
}
