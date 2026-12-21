import { createSignal } from "solid-js";
import type { LockerSession, Roster, Student, Workspace } from "../../app/workspace-schema.ts";
import { activityName, activityRecord } from "../activities/model.ts";
import { createAttendance } from "../classes/attendance-model.ts";
import { uniqueStudentIds } from "../classes/roster-model.ts";
import { updateAttendance } from "../losik/turns.ts";

type Source = { label?: string; students: Student[]; option?: string; refreshOf?: string };

export function hasTurnProgress(session?: LockerSession) {
  return Boolean(
    session &&
    (session.current || session.drawn.length || session.queue.length || session.served.length),
  );
}

/** The first locker identifies the round. Keep the roster and mode across rounds. */
export function turnsForRound(previous: LockerSession | undefined, roundId: string): LockerSession {
  if (previous?.roundId === roundId) return previous;
  return {
    rosterKey: "",
    students: [],
    mode: "single",
    ...previous,
    roundId,
    drawn: [],
    queue: [],
    served: [],
    current: "",
  };
}

/** Without a full snapshot, the selected subset already includes present guests. */
function savedRoster(session: LockerSession) {
  if (session.roster) return session.roster;
  if (!session.guests?.length) return session.students;
  const guestIds = new Set(session.guests.map((person) => person.id));
  return session.students.filter((person) => !guestIds.has(person.id));
}

/** Ignore property order and unrelated metadata from older backups. */
function sameRoster(saved: Student[], live: Student[]) {
  return (
    saved.length === live.length &&
    saved.every((person, index) => {
      const next = live[index];
      return (
        person.id === next.id &&
        person.name === next.name &&
        person.temporary === next.temporary &&
        person.absent === next.absent
      );
    })
  );
}

/** Show a changed source separately so opening the dialog never replaces saved pupils. */
function rosterChoices(session: LockerSession, state: Workspace, pupils: Student[]) {
  const rosters = new Map<string, Source>();
  for (const entry of state.classes) {
    if (!entry.archived && entry.students.length)
      rosters.set("class:" + entry.id, { label: entry.name, students: entry.students });
  }
  if (pupils.length) {
    // activityRecord initializes missing indexes. Keep that write out of the workspace.
    const lesson = activityRecord({ ...state, activities: { ...state.activities } }, "losik");
    rosters.set("losik:" + lesson.id, {
      label: "Losik · " + activityName("losik", lesson),
      students: pupils,
    });
  }
  const { rosterKey, rosterLabel } = session;
  if (!rosterKey) return rosters;
  const live = rosters.get(rosterKey);
  const students = savedRoster(session);
  if (live && live.label === rosterLabel && sameRoster(students, live.students)) {
    rosters.set(rosterKey, { label: rosterLabel, students });
  } else {
    rosters.set(rosterKey, {
      label: rosterLabel,
      students,
      option: (rosterLabel ?? live?.label ?? "Uczestnicy") + " (zapisana lista)",
    });
    // Only a live class: or losik: key can have a refresh option. Never persist its prefix.
    if (live)
      rosters.set("refresh:" + rosterKey, {
        ...live,
        option: "Odśwież: " + live.label,
        refreshOf: rosterKey,
      });
  }
  return rosters;
}

/** Keep one attendance draft per option until the settings dialog closes.
 * @param session Saved turns for the open round.
 * @param state Classes and active lesson in the current workspace.
 * @param pupils Present participants in the active Losik lesson.
 */
export function createTurnSettings(
  session: LockerSession,
  state: Workspace,
  pupils: Student[],
  shared: ReadonlyMap<string, Roster> = new Map(),
) {
  const rosters = rosterChoices(session, state, pupils);
  for (const [key, roster] of shared) {
    rosters.delete("refresh:" + key);
    rosters.set(key, { label: roster.label, students: roster.students });
  }
  const { rosterKey, roundId } = session;
  const drafts = new Map<string, ReturnType<typeof createAttendance>>();
  const [key, setKey] = createSignal(rosterKey);
  const [names, setNames] = createSignal(new Map<string, string>());
  const [promotions, setPromotions] = createSignal(new Map<string, boolean>());
  const [mode, setMode] = createSignal(session.mode);
  const identity = () => rosters.get(key())?.refreshOf ?? key();
  const previousGuests = () => (key() && identity() === rosterKey ? (session.guests ?? []) : []);
  const modeChanged = () => !!key() && mode() !== session.mode;

  /** A missing source disables turns. A null draft marks repeated IDs in an enabled source. */
  function attendance() {
    const source = rosters.get(key());
    if (!source) return;
    if (!drafts.has(key())) {
      const current = shared.get(key());
      if (current) {
        const selected = new Set(
          current.students
            .filter((person) => !current.excluded.includes(person.id))
            .map((person) => person.id),
        );
        const draft = createAttendance(current.students, selected);
        drafts.set(key(), draft);
        return draft;
      }
      const saved = identity() === rosterKey;
      if (saved && !uniqueStudentIds(session.students)) return null;
      const selected = new Set(
        (saved ? session.students : source.students).map((person) => person.id),
      );
      if (source.refreshOf) {
        const previous = savedRoster(session);
        if (!uniqueStudentIds([...previous, ...previousGuests()])) return null;
        const known = new Set(previous.map((person) => person.id));
        for (const pupil of source.students) if (!known.has(pupil.id)) selected.add(pupil.id);
      }
      drafts.set(key(), createAttendance([...source.students, ...previousGuests()], selected));
    }
    return drafts.get(key());
  }

  function changed() {
    return (
      key() !== rosterKey ||
      modeChanged() ||
      [...names().values()].some(Boolean) ||
      [...promotions().values()].some(Boolean) ||
      [...drafts.values()].some((draft) => draft?.changed())
    );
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
    if (identity() !== target.rosterKey || nextMode !== target.mode) {
      Object.assign(target, { drawn: [], queue: [], served: [], current: "" });
    } else updateAttendance(target, students);
    Object.assign(target, {
      rosterKey: identity(),
      rosterLabel: source?.label,
      roster: source?.students,
      guests: shared.has(key())
        ? students.filter((person) => person.temporary)
        : [...previousGuests(), ...added],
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
    shared: () => shared.has(key()),
    listName: () => names().get(key()) ?? "",
    setListName: (value: string) => setNames(new Map(names()).set(key(), value)),
    promote: () => promotions().get(key()) ?? false,
    setPromote: (value: boolean) => setPromotions(new Map(promotions()).set(key(), value)),
    changed,
    resetsProgress: () => hasTurnProgress(session) && (identity() !== rosterKey || modeChanged()),
    apply,
  };
}
