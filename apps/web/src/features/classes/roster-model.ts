import type { Student } from "../../app/workspace-schema.ts";

/** Copy a class into a lesson on explicit refresh, keeping guests who haven't joined the class.
 * @param saved Current class members.
 * @param lesson Previous lesson snapshot, including absent pupils.
 */
export function refreshedStudents(saved: Student[], lesson: Student[]) {
  const memberIds = new Set(saved.map((student) => student.id));
  const guests = lesson.filter((student) => student.temporary && !memberIds.has(student.id));
  return [...structuredClone(saved), ...guests];
}
