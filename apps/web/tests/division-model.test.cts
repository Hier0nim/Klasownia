import type { Division } from "../src/app/workspace-schema.ts";

const assert = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");
const model = import("../src/features/teams/division-model.ts");

/** Three pins exceed the target size. Two pupils on different teams share a name. */
function pinnedPairs() {
  const students = ["Ada", "Jan", "Ewa", "Ada", "Ola", "Iga", "Filip", "Igor"].map((name, i) => ({
    id: String(i),
    name,
  }));
  const groups: Division = {
    mode: "size",
    size: 2,
    count: 2,
    locked: ["0", "1", "2", "8"],
    teams: [
      { name: "Lisy", color: 3, members: students.slice(0, 3) },
      { name: "Wilki", color: 4, members: [...students.slice(3), { id: "8", name: "Leon" }] },
    ],
  };
  return { groups, students };
}

test("preview accounts for pins without changing the division, roster or random sequence", async (t) => {
  const { divisionPreview } = await model;
  const { groups, students } = pinnedPairs();
  const before = structuredClone({ groups, students });
  const random = t.mock.method(Math, "random", () => 0.5);

  assert.deepEqual(divisionPreview(groups, students), { count: 4, min: 1, max: 3 });
  assert.deepEqual({ groups, students }, before);
  assert.equal(random.mock.callCount(), 0);
});

test("preview reports zero teams and sizes when nobody is present", async () => {
  const { divisionPreview } = await model;
  assert.deepEqual(divisionPreview(pinnedPairs().groups, []), { count: 0, min: 0, max: 0 });
});

test("draw shuffles the roster but keeps present pins, team details and settings", async (t) => {
  const { drawDivision } = await model;
  const { groups, students } = pinnedPairs();
  const ids = students.map(({ id }) => id);
  const random = t.mock.method(Math, "random", () => 0.5);

  assert.equal(drawDivision(groups, students), true);
  assert.ok(random.mock.callCount() > 0);
  const { teams, locked, ...settings } = groups;
  assert.deepEqual(
    teams.map(({ members }) => members.length),
    [3, 2, 2, 1],
  );
  assert.deepEqual(teams.flatMap(({ members }) => members.map(({ id }) => id)).sort(), ids);
  assert.deepEqual(teams[0].members.map(({ id }) => id).sort(), ["0", "1", "2"]);
  assert.deepEqual(locked, ["0", "1", "2"]);
  assert.deepEqual(
    teams.slice(0, 2).map(({ name, color }) => ({ name, color })),
    [
      { name: "Lisy", color: 3 },
      { name: "Wilki", color: 4 },
    ],
  );
  assert.deepEqual(settings, { mode: "size", size: 2, count: 2 });
});
