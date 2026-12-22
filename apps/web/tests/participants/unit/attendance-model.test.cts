const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

test("ambiguous participant IDs block editing only the affected roster", async () => {
  const { createAttendance } = await import("../../../src/features/classes/attendance-model.ts");
  const students = [
    { id: "p", name: "Ala" },
    { id: "p", name: "Ola", temporary: true },
  ];
  assert.equal(createAttendance(students, new Set()), null);
  for (const student of students) assert.ok(createAttendance([student], new Set(["p"])));
});

test("equal names with distinct opaque IDs can be excluded separately or all at once", async () => {
  const { createAttendance } = await import("../../../src/features/classes/attendance-model.ts");
  const students = [
    { id: "a\ud800", name: "Ada" },
    { id: "a\ufffd", name: "Ada", temporary: true },
  ];
  const draft = createAttendance(students, new Set(["a\ud800", "a\ufffd", "removed"]));
  assert.ok(draft);
  draft.select([students[0]], false);
  assert.deepEqual(draft.read()?.present, new Set(["a\ufffd"]));
  assert.equal(draft.changed(), true);
  draft.select(students, true);
  assert.equal(draft.changed(), false);
  draft.select(students, false);
  assert.deepEqual(draft.read(), { present: new Set(), added: [] });
});

test("only checked new guests are added and a retry does not consume pending names", async () => {
  const { createAttendance } = await import("../../../src/features/classes/attendance-model.ts");
  const draft = createAttendance([], new Set());
  assert.ok(draft);
  const name = "😀".repeat(40);
  draft.setPending(`  ${name}  ; Ola\n${name}`);
  assert.equal(draft.stage(), true);
  assert.equal(draft.pending(), "");
  const [first, second, third] = draft.guests();
  assert.notEqual(first.id, third.id);
  draft.select([first, second], false);
  draft.setPending(" Borys\tEwa ");
  for (const result of [draft.read(), draft.read()]) {
    assert.ok(result);
    assert.deepEqual(result.added[0], { id: third.id, name, temporary: true });
    assert.deepEqual(
      result.added.map((guest) => guest.name),
      [name, "Borys", "Ewa"],
    );
  }
  assert.equal(draft.pending(), " Borys\tEwa ");
});

test("one name over 80 UTF-16 units rejects the entire batch on Enter and Save", async () => {
  const { createAttendance } = await import("../../../src/features/classes/attendance-model.ts");
  const draft = createAttendance([], new Set());
  assert.ok(draft);
  const text = `Ada\n${"😀".repeat(40)}a;Jan`;
  draft.setPending(text);
  assert.equal(draft.changed(), true);
  assert.equal(draft.stage(), false);
  assert.equal(draft.read(), null);
  assert.deepEqual(draft.guests(), []);
  assert.equal(draft.pending(), text);
  draft.setPending("");
  assert.equal(draft.changed(), false);
});
