const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

test("refresh replaces a promoted guest by ID and keeps another guest with the same name", async () => {
  const { refreshedStudents } = await import("../../../src/features/classes/roster-model.ts");
  const saved = [{ id: "promoted", name: "Anna" }];
  const lesson = [
    { id: "removed", name: "Jan" },
    { id: "promoted", name: "Ania", temporary: true },
    { id: "guest", name: "Anna", temporary: true },
  ];
  const expected = [
    { id: "promoted", name: "Anna" },
    { id: "guest", name: "Anna", temporary: true },
  ];

  const refreshed = refreshedStudents(saved, lesson);
  assert.ok(refreshed);
  assert.deepEqual(refreshed, expected);
  assert.deepEqual(refreshedStudents(saved, refreshed), expected);

  refreshed[0].name = "Ania";
  assert.deepEqual(saved, [{ id: "promoted", name: "Anna" }]);
});

for (const input of ["saved class", "lesson"] as const) {
  test(`refresh rejects duplicate IDs in the ${input} before merging guests`, async () => {
    const { refreshedStudents } = await import("../../../src/features/classes/roster-model.ts");
    const member = { id: "a", name: "Anna" };
    const guest = { id: "g", name: "Jan", temporary: true };
    const saved = input === "saved class" ? [member, { ...member, name: "Ada" }] : [member];
    const lesson = input === "lesson" ? [guest, { ...guest, name: "Jaś" }] : [guest];
    assert.equal(refreshedStudents(saved, lesson), null);
  });
}

test("removing one namesake and correcting another row keeps each survivor's ID and metadata", async () => {
  const { readRoster } = await import("../../../src/features/classes/roster-model.ts");
  const initial = [
    { id: "first", name: "Ala" },
    { id: "second", name: "Ala" },
    { id: "a/b?", name: "Bartek", extra: { group: 2 } },
  ];
  const data = new FormData();
  data.set("removed-0", "1");
  data.set("pupil-1", "Ala");
  data.set("pupil-2", " Bartosz ");
  data.append("new-pupil", "Ola");
  data.set("add-names", "Ala; Ola");

  const saved = readRoster(data, initial, "edit");
  assert.ok(saved);
  assert.deepEqual(saved.slice(0, 2), [
    { id: "second", name: "Ala" },
    { id: "a/b?", name: "Bartosz", extra: { group: 2 } },
  ]);
  assert.deepEqual(
    saved.slice(2).map(({ name }) => name),
    ["Ola", "Ala", "Ola"],
  );
  assert.equal(new Set([...initial, ...saved].map(({ id }) => id)).size, 6);
});

test("paste preserves spelling and spacing while warnings match equivalent accents only", async () => {
  const { splitNames, duplicateNames } =
    await import("../../../src/features/classes/roster-model.ts");
  const names = splitNames(" ŻANETA  K.\r\nZ\u0307aneta K.\tZaneta K.; ; Anna-Maria, A.\rJan");
  assert.deepEqual(names, ["ŻANETA  K.", "Z\u0307aneta K.", "Zaneta K.", "Anna-Maria, A.", "Jan"]);
  assert.deepEqual(duplicateNames(names), new Set(["żaneta k."]));
  assert.equal(duplicateNames(["Zaneta", "Żaneta"]).size, 0);
});

test("promotion keeps guest identity without attendance flags, a fresh one-off starts with a new ID", async () => {
  const { readRoster } = await import("../../../src/features/classes/roster-model.ts");
  const guest = { id: "guest", name: "Ada", temporary: true, absent: true, extra: 7 };
  const data = new FormData();
  data.set("pupil-0", "Ada");
  data.set("add-names", "");

  assert.deepEqual(readRoster(data, [guest], "promote"), [{ id: "guest", name: "Ada", extra: 7 }]);
  assert.deepEqual(readRoster(data, [guest], "edit"), [guest]);
  const blank = new FormData();
  blank.set("add-names", "Ada");
  const fresh = readRoster(blank, [], "edit");
  assert.ok(fresh);
  assert.notEqual(fresh[0].id, guest.id);
  assert.deepEqual(fresh, [{ id: fresh[0].id, name: "Ada" }]);
});

for (const [problem, values] of [
  ["missing", []],
  ["repeated", ["Jan", "Jan"]],
  ["blank", ["  "]],
  ["multiline", ["Jan\nOla"]],
] as const) {
  test(`a ${problem} pupil field rejects the whole edit without changing the roster`, async () => {
    const { readRoster } = await import("../../../src/features/classes/roster-model.ts");
    const initial = [
      { id: "a", name: "Ala" },
      { id: "b", name: "Jan" },
    ];
    const original = structuredClone(initial);
    const data = new FormData();
    data.set("pupil-0", "Ada");
    for (const value of values) data.append("pupil-1", value);
    data.set("add-names", "Ola");

    assert.equal(readRoster(data, initial, "edit"), null);
    assert.deepEqual(initial, original);
  });
}

test("legacy rosters allow equal names but block ambiguous IDs and names the editor cannot preserve", async () => {
  const { canEditRoster } = await import("../../../src/features/classes/roster-model.ts");
  const pupil = { id: "a/b?", name: "Ada" };
  assert.ok(canEditRoster([pupil, { ...pupil, id: "b" }]));
  assert.equal(canEditRoster([pupil, { ...pupil, name: "Jan" }]), false);
  assert.equal(canEditRoster([{ ...pupil, name: "Ada\rJan" }]), false);
  assert.equal(canEditRoster([{ ...pupil, name: "  " }]), false);
  assert.equal(canEditRoster([pupil], "7A\n7B"), false);
});
