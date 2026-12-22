import { createSignal } from "solid-js";
import { id } from "../../app/storage.ts";
import type { Student } from "../../app/workspace-schema.ts";
import { splitNames, uniqueStudentIds } from "./roster-model.ts";

/** Keep the former input limit per trimmed name, measured in UTF-16 code units. */
function guestNames(text: string) {
  const names = splitNames(text);
  return names.some((name) => name.length > 80) ? null : names;
}

/** Keep opaque IDs out of form fields. Ambiguous legacy rosters cannot be edited.
 * @param students Full roster including previously saved guests.
 * @param selected Initially present IDs, possibly from an older snapshot.
 */
export function createAttendance(students: Student[], selected: Set<string>) {
  if (!uniqueStudentIds(students)) return null;
  const initial = new Set(
    students.filter((person) => selected.has(person.id)).map((person) => person.id),
  );
  const [present, setPresent] = createSignal(initial);
  const [guests, setGuests] = createSignal<Student[]>([]);
  const [pending, setPending] = createSignal("");
  const names = () => guestNames(pending());

  /** Apply one checkbox or a filtered bulk action without touching hidden choices. */
  function select(rows: Student[], checked: boolean) {
    const next = new Set(present());
    for (const person of rows) {
      if (checked) next.add(person.id);
      else next.delete(person.id);
    }
    setPresent(next);
  }

  function additions() {
    return names()?.map((name) => ({ id: id(), name, temporary: true }));
  }

  /** Enter stages a whole batch. Invalid text remains available for correction. */
  function stage() {
    const batch = additions();
    if (!batch) return false;
    setGuests([...batch, ...guests()]);
    select(batch, true);
    setPending("");
    return true;
  }

  /** Save pending names once without consuming the draft if the write fails. */
  function read() {
    const batch = additions();
    if (!batch) return null;
    const added = [...guests().filter((guest) => present().has(guest.id)), ...batch];
    return { present: present(), added };
  }

  function changed() {
    return (
      pending() !== "" ||
      guests().length > 0 ||
      present().size !== initial.size ||
      [...initial].some((key) => !present().has(key))
    );
  }

  function newLesson() {
    setPresent(new Set(students.filter((person) => !person.temporary).map((person) => person.id)));
    setGuests([]);
    setPending("");
  }
  return {
    students,
    present,
    guests,
    pending,
    setPending,
    names,
    select,
    stage,
    read,
    changed,
    newLesson,
  };
}
