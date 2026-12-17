import type { SavedClass, Student } from "../../../app/workspace-schema.ts";
import { sameJson } from "../../../app/teaching-documents.ts";
import type { Snapshot } from "./rows.ts";

export type ClassAction =
  | { kind: "createClass"; entry: SavedClass }
  | { kind: "renamePupil"; classId: string; student: Student; name: string }
  | { kind: "deleteClass"; classId: string }
  | { kind: "classForm"; entry: SavedClass };

/** A form submission is one edit. Only a sole name change can use rename-pupil. */
export function classForm(before: SavedClass | undefined, entry: SavedClass): ClassAction {
  if (!before) return { kind: "createClass", entry };
  const edits = before.students.filter(
    (student) => entry.students.find((other) => other.id === student.id)?.name !== student.name,
  );
  if (edits.length === 1) {
    const student = edits[0];
    const name = entry.students.find((other) => other.id === student.id)?.name;
    if (
      name &&
      sameJson(entry, {
        ...before,
        students: before.students.map((item) => (item === student ? { ...student, name } : item)),
      })
    )
      return { kind: "renamePupil", classId: entry.id, student, name };
  }
  return { kind: "classForm", entry };
}

/** Match imported IDs only within their owner, and only when unambiguous. */
export function pupilRow(rows: Snapshot, action: Extract<ClassAction, { kind: "renamePupil" }>) {
  const parent = rows.classes.find((row) => row.value?.sourceId === action.classId);
  if (!parent) return;
  const matches = rows.pupils.filter(
    (row) => row.key.classId === parent.key && row.value?.sourceId === action.student.id,
  );
  if (matches.length === 1) return matches[0];
}
export function createClass(rows: Snapshot, entry: SavedClass) {
  const { id: sourceId, name, archived, students, ...extra } = entry;
  const pupils = students.map(({ id: sourceId, name, absent, temporary, ...extra }) => ({
    pupilId: crypto.randomUUID(),
    sourceId,
    name,
    absent,
    temporary,
    extensions: Object.keys(extra).length ? extra : undefined,
  }));
  const position = rows.classes.reduce((max, row) => Math.max(max, row.position ?? -1), -1) + 1;
  return {
    classId: crypto.randomUUID(),
    position,
    sourceId,
    name,
    archived,
    pupils,
    extensions: Object.keys(extra).length ? extra : undefined,
  };
}
