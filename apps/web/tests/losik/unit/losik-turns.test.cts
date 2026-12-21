import type { Picker, Student } from "../../../src/app/workspace-schema.ts";

const assert: typeof import("node:assert/strict") = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");

/** Give each fixture pupil a stable identifier. @param {...string} ids Pupil identifiers. */
function pupils(...ids: string[]): Student[] {
  return ids.map((id) => ({ id, name: id }));
}

test("single draws cover every present pupil before the next round starts", async () => {
  const { pickStudent } = await import("../../../src/features/losik/turns.ts");
  const students = pupils("a", "b", "c");
  const picker: Picker = {
    mode: "single",
    drawn: [],
    queue: [],
    current: "",
    served: [],
  };
  students.forEach(() => pickStudent(picker, students));
  assert.deepEqual([...picker.drawn].sort(), ["a", "b", "c"]);
  pickStudent(picker, students);
  assert.deepEqual(picker.drawn, [picker.current]);
});

test("deferral, attendance edits and late arrivals preserve an existing queue", async () => {
  const { advancePickerTurn, deferPickerTurn, makePickerQueue, updateAttendance } =
    await import("../../../src/features/losik/turns.ts");
  const students = pupils("a", "b", "c");
  assert.deepEqual(makePickerQueue(students).sort(), ["a", "b", "c"]);
  const picker: Picker = {
    mode: "queue",
    drawn: [],
    queue: ["b", "c"],
    current: "b",
    served: ["a"],
  };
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
  const { updateAttendance } = await import("../../../src/features/losik/turns.ts");
  const picker: Picker = {
    mode: "queue",
    drawn: ["a"],
    queue: [],
    served: [],
    current: "a",
  };
  updateAttendance(picker, pupils("b", "c"));
  assert.deepEqual(picker, {
    mode: "queue",
    queue: [],
    served: [],
    current: "",
    drawn: ["a"],
  });
});
