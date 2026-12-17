const assert = require("node:assert/strict");
const test = require("node:test");

/** Give each fixture pupil a stable identifier. @param {...string} ids Pupil identifiers. */
function pupils(...ids) {
  return ids.map((id) => ({ id, name: id }));
}

test("single draws cover every present pupil before the next round starts", async () => {
  const { pickStudent } = await import("../../src/features/losik/turns.ts");
  const students = pupils("a", "b", "c");
  const picker = { drawn: [], current: "" };
  students.forEach(() => pickStudent(picker, students));
  assert.deepEqual([...picker.drawn].sort(), ["a", "b", "c"]);
  pickStudent(picker, students);
  assert.deepEqual(picker.drawn, [picker.current]);
});

test("deferral, attendance edits and late arrivals preserve an existing queue", async () => {
  const { advancePickerTurn, deferPickerTurn, makePickerQueue, updateAttendance } =
    await import("../../src/features/losik/turns.ts");
  const students = pupils("a", "b", "c");
  assert.deepEqual(makePickerQueue(students).sort(), ["a", "b", "c"]);
  const picker = { current: "b", queue: ["b", "c"], served: ["a"] };
  deferPickerTurn(picker.queue);
  assert.deepEqual(picker.queue, ["c", "b"]);
  updateAttendance(picker, pupils("a", "c", "d"));
  assert.equal(picker.current, "");
  assert.deepEqual(picker.queue, ["c", "d"]);
  advancePickerTurn(picker);
  advancePickerTurn(picker);
  updateAttendance(picker, pupils("a", "c", "d", "e"));
  assert.deepEqual(picker.queue, ["e"]);
  assert.deepEqual(picker.served, ["a", "c", "d"]);
});

test("attendance edits leave an untouched queue empty and retain draw history", async () => {
  const { updateAttendance } = await import("../../src/features/losik/turns.ts");
  const picker = { queue: [], served: [], current: "a", drawn: ["a"] };
  updateAttendance(picker, pupils("b", "c"));
  assert.deepEqual(picker, { queue: [], served: [], current: "", drawn: ["a"] });
});
