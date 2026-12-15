import { createSignal } from "solid-js";
import type { LockerSession, SavedClass, Student } from "../../app/workspace-schema.ts";
import { createAttendance } from "../classes/attendance-model.ts";
import { uniqueStudentIds } from "../classes/roster-model.ts";
import { updateAttendance } from "../losik/turns.ts";

type Source = { label?: string; students: Student[] };

/** Without a full snapshot, the selected subset already includes present guests. */
function savedRoster(session: LockerSession) {
  if (session.roster) return session.roster;
  if (!session.guests?.length) return session.students;
  const guestIds = new Set(session.guests.map((person) => person.id));
  return session.students.filter((person) => !guestIds.has(person.id));
}

/** Keep one attendance draft per source until the settings dialog closes.
 * @param session Saved turns for the open round.
 * @param classes Available classes, including archived ones.
 * @param pupils Present participants in the active Losik lesson.
 */
export function createTurnSettings(
  session: LockerSession,
  classes: SavedClass[],
  pupils: Student[],
) {
  const rosters = new Map<string, Source>();
  for (const entry of classes) {
    if (!entry.archived && entry.students.length)
      rosters.set("class:" + entry.id, { label: entry.name, students: entry.students });
  }
  if (pupils.length) rosters.set("losik", { label: "Uczestnicy z Losika", students: pupils });
  const { rosterKey, roundId } = session;
  if (rosterKey && !rosters.has(rosterKey)) {
    rosters.set(rosterKey, {
      label: session.rosterLabel,
      students: savedRoster(session),
    });
  }

  const drafts = new Map<string, ReturnType<typeof createAttendance>>();
  const [key, setKey] = createSignal(rosterKey);
  const [mode, setMode] = createSignal(session.mode);
  const previousGuests = () => (key() && key() === rosterKey ? (session.guests ?? []) : []);
  const settingsChanged = () => key() !== rosterKey || (!!key() && mode() !== session.mode);
  const hasProgress = session.drawn.length || session.queue.length || session.served.length;

  /** A missing source disables turns. A null draft marks repeated IDs in an enabled source. */
  function attendance() {
    const source = rosters.get(key());
    if (!source) return;
    if (!drafts.has(key())) {
      const selected = key() === rosterKey ? session.students : source.students;
      if (key() === rosterKey && !uniqueStudentIds(selected)) return null;
      drafts.set(
        key(),
        createAttendance(
          [...source.students, ...previousGuests()],
          new Set(selected.map((person) => person.id)),
        ),
      );
    }
    return drafts.get(key());
  }

  function changed() {
    return settingsChanged() || [...drafts.values()].some((draft) => draft?.changed());
  }

  /** Apply only the selected source to the cloned proposal, never the live round. */
  function apply(target?: LockerSession) {
    if (!target || target.roundId !== roundId) return "Ta runda nie jest już dostępna.";
    const source = rosters.get(key());
    const draft = attendance();
    if (key() && !draft) return "Wybierz inną listę albo wyłącz losowanie.";
    const choices = draft?.read();
    if (choices === null) return null;
    const added = choices?.added ?? [];
    const students =
      choices && draft
        ? [...draft.students.filter((person) => choices.present.has(person.id)), ...added]
        : [];
    if (key() && !students.length) return "Zaznacz co najmniej jedną osobę albo wyłącz losowanie.";
    const nextMode = key() ? mode() : target.mode;
    if (key() !== target.rosterKey || nextMode !== target.mode) {
      Object.assign(target, { drawn: [], queue: [], served: [], current: "" });
    } else updateAttendance(target, students);
    Object.assign(target, {
      rosterKey: key(),
      rosterLabel: source?.label,
      roster: source?.students,
      guests: [...previousGuests(), ...added],
      mode: nextMode,
      students,
    });
    return "";
  }

  return {
    sources: [...rosters],
    key,
    setKey,
    mode,
    setMode,
    attendance,
    changed,
    apply,
    warnReset: () => Boolean(hasProgress && settingsChanged()),
  };
}
