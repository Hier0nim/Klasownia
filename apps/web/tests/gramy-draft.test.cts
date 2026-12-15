const assert = require("node:assert/strict");
const test = require("node:test");

test("replay copies guests, absences and team identities but not the finished fixtures", async () => {
  const { replayDraft } = await import("../src/features/gramy/draft.ts");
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
