import type { Picker, Student } from "../../app/workspace-schema.ts";

/** Return a shuffled copy using Fisher-Yates. */
export function shuffle<T>(items: readonly T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/** Draw without repeats until everyone present has had a turn. */
export function pickStudent(picker: Picker, students: Student[], random = Math.random()) {
  let choices = students.filter((student) => !picker.drawn.includes(student.id));
  if (!choices.length) {
    picker.drawn = [];
    choices = students;
  }
  const drawn = choices[Math.floor(random * choices.length)];
  picker.current = drawn?.id || "";
  if (drawn) picker.drawn.push(drawn.id);
}

/** Queue stable pupil IDs, so a name change keeps the pupil's turn. */
export function makePickerQueue(students: Student[]) {
  return shuffle(students).map((student) => student.id);
}

/** Record the completed turn so attendance updates do not queue that pupil again. */
export function advancePickerTurn(picker: Pick<Picker, "queue" | "served">) {
  picker.served.push(...picker.queue.splice(0, 1));
}

/** Move the first person to the end of the queue. */
export function deferPickerTurn(queue: string[]) {
  if (queue.length > 1) queue.push(...queue.splice(0, 1));
}

/** Preserve queued turns when pupils arrive or leave. An untouched queue stays empty.
 * @param students Pupils who are present.
 */
export function updateAttendance(picker: Picker, students: Student[]) {
  const ids = new Set(students.map((student) => student.id));
  if (!ids.has(picker.current)) picker.current = "";
  picker.queue = attendanceQueue(picker.queue, picker.served, ids);
}

export function attendanceQueue(
  queue: readonly string[],
  served: readonly string[],
  present: ReadonlySet<string>,
) {
  if (!queue.length && !served.length) return [];
  const waiting = queue.filter((id) => present.has(id));
  const accounted = new Set([...waiting, ...served]);
  return [...waiting, ...[...present].filter((id) => !accounted.has(id))];
}
