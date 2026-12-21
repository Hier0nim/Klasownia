import { id } from "../../app/storage.ts";
import type { Student } from "../../app/workspace-schema.ts";

/** Copy a class into a lesson on explicit refresh, keeping guests who haven't joined the class.
 * @returns null if either snapshot has ambiguous IDs. IDs shared across snapshots are expected.
 * @param saved Current class members.
 * @param lesson Previous lesson snapshot, including absent pupils.
 */
export function refreshedStudents(saved: Student[], lesson: Student[]) {
  if (!uniqueStudentIds(saved) || !uniqueStudentIds(lesson)) return null;
  const memberIds = new Set(saved.map((student) => student.id));
  const guests = lesson.filter((student) => student.temporary && !memberIds.has(student.id));
  return [...structuredClone(saved), ...guests];
}

/** Parse the add field without treating spaces, commas or hyphens as delimiters. */
export function splitNames(text: string) {
  return text
    .split(/[\r\n;\t]+/)
    .map((name) => name.trim())
    .filter(Boolean);
}

/** Compare names for search and warnings only, never for identity. */
export function normalized(name: string) {
  return name.trim().replace(/\s+/g, " ").normalize("NFC").toLocaleLowerCase("pl");
}

/** Include pending additions when warning about repeated names. */
export function duplicateNames(names: string[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of names) {
    const key = normalized(name);
    if (key && seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}

/** Check one roster, not other snapshots that share the same participants. */
export function uniqueStudentIds(students: Student[]) {
  return new Set(students.map((student) => student.id)).size === students.length;
}

/** Legacy backups may contain ambiguous IDs or text a single-line field can't round-trip. */
export function canEditRoster(students: Student[], className = "") {
  const unsafe = /[\r\n\uD800-\uDFFF]/u;
  return (
    uniqueStudentIds(students) &&
    !unsafe.test(className) &&
    students.every(({ name }) => name.trim() && !unsafe.test(name))
  );
}

/** Slots never move: removal disables the field and undo restores it in place.
 * @param data Form with one name or explicit removal per original slot.
 * @param initial Original records. Opaque IDs never pass through form fields.
 * @param target Keep each record intact unless promoting a lesson to a reusable class.
 */
export function readRoster(data: FormData, initial: Student[], target: "edit" | "promote") {
  const saved = new Map<string, Student>();
  for (const [slot, student] of initial.entries()) {
    const names = data.getAll(`pupil-${slot}`);
    if (data.has(`removed-${slot}`)) {
      if (names.length) return null;
      continue;
    }
    const value = names[0];
    if (names.length !== 1 || typeof value !== "string" || !value.trim() || /[\r\n]/.test(value))
      return null;
    const name = value === student.name ? value : value.trim();
    if (target === "promote") {
      const { temporary, absent, ...member } = student;
      saved.set(`pupil-${slot}`, { ...member, name });
    } else saved.set(`pupil-${slot}`, { ...student, name });
  }
  // Form fields follow the displayed order; original slot numbers keep namesakes distinct.
  const result: Student[] = [];
  data.forEach((value, key) => {
    if (key === "new-pupil" && typeof value === "string" && value.trim() && !/[\r\n]/.test(value)) {
      result.push({ id: id(), name: value.trim() });
    } else {
      const person = saved.get(key);
      if (person) result.push(person);
    }
  });
  if (result.length !== saved.size + data.getAll("new-pupil").length) return null;
  const pending = data.get("add-names");
  if (typeof pending !== "string") return null;
  for (const value of splitNames(pending)) {
    if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value)) return null;
    result.push({ id: id(), name: value.trim() });
  }
  return result;
}
