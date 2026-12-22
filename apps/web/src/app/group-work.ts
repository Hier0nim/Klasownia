import { updateAttendance } from "../features/losik/turns.ts";
import { updateDivisionAttendance } from "../features/teams/division-model.ts";
import { requiredGuardsForChanges } from "../features/participants/index.ts";
import type {
  DivisionRecord,
  DrawRecord,
  GroupSnapshot,
  RecordChange,
  TeamSnapshot,
} from "../storage/types.ts";
import {
  planAttendance,
  prepareRosterDraft,
  sessionRoster,
  type ParticipantStore,
} from "./participant-store.ts";
import type { Division, Picker, Student } from "./workspace-schema.ts";

function present(group: GroupSnapshot) {
  const { students, excluded } = sessionRoster(group);
  const absent = new Set(excluded);
  return students.filter((person) => !absent.has(person.id));
}

export function encodeDraw(picker: Picker): DrawRecord {
  const { mode, current, drawn, queue, served } = picker;
  if (mode === "single" && !current && !queue.length && !served.length && !drawn.length)
    return { status: "empty" };
  return {
    status: "realized",
    mode,
    winnerId: current || null,
    queue: [...queue],
    served: [...served],
    drawnIds: [...drawn],
    noRepeat: drawn.length,
  };
}

export function decodeDraw(group: GroupSnapshot): Picker {
  const row = group.draw.value;
  if (row.status === "empty")
    return { mode: "single", drawn: [], served: [], queue: [], current: "" };
  const picker: Picker = {
    mode: row.mode ?? "single",
    current: row.winnerId ?? "",
    drawn: [...(row.drawnIds ?? [])],
    queue: [...row.queue],
    served: [...(row.served ?? [])],
  };
  updateAttendance(picker, present(group));
  return picker;
}

export function encodeDivision(
  division: Division,
  group?: GroupSnapshot,
  profiles: Pick<ReadonlySet<string>, "has"> | undefined = group?.profiles,
): DivisionRecord {
  const { mode, count, size } = division;
  if (!division.teams.length) return { status: "empty", mode, count, size };
  const previous = group?.division.value;
  const old = previous?.status === "realized" ? previous.teams : [];
  const teams = division.teams.map(({ teamId, members, name, color }, i) => ({
    teamId: teamId ?? old[i]?.teamId ?? crypto.randomUUID(),
    name,
    ...(color !== undefined && { color }),
    participantIds: members.map((person) => person.id),
  }));
  const assigned = new Set(teams.flatMap((team) => team.participantIds));
  const captured =
    previous?.status === "realized"
      ? previous.captured?.filter((person) => assigned.has(person.participantId))
      : undefined;
  // The next draw's settings can change without reshuffling the displayed teams.
  const value =
    mode === "count"
      ? teams.length
      : Math.max(size, ...teams.map((team) => team.participantIds.length));
  return {
    status: "realized",
    mode,
    count,
    size,
    value,
    teams,
    pins: division.locked.filter((id) => assigned.has(id) && (!profiles || profiles.has(id))),
    ...(captured?.length && { captured }),
  };
}

/** Save a tool roster edit together with the placement reconciliation in one transaction. */
export async function saveRosterWithDivision(
  db: Pick<ParticipantStore, "store" | "refresh">,
  group: GroupSnapshot,
  students: Student[],
  division: Division,
) {
  const draft = prepareRosterDraft(db.store, group, students);
  const absent = new Set(group.session.value.absentIds);
  const next = structuredClone(division);
  updateDivisionAttendance(next, [
    ...draft.entries
      .filter((entry) => !absent.has(entry.participantId))
      .map(({ participantId, displayName, label }) => ({
        id: participantId,
        name: displayName,
        label,
      })),
    ...sessionRoster(group).students.filter((person) => person.temporary),
  ]);
  const value = encodeDivision(next, group);
  const unchanged = JSON.stringify(value) === JSON.stringify(group.division.value);
  await draft.save(undefined, unchanged ? undefined : value);
  return db.refresh(group.groupId);
}

/** Commit an editor proposal before changing the displayed teams, including any new guests. */
export async function saveTeamEdits(
  db: Pick<ParticipantStore, "store" | "refresh">,
  group: GroupSnapshot,
  division: Division,
  added: readonly Student[],
) {
  const attendance = added.length
    ? (
        await planAttendance(
          db.store,
          group,
          new Set(present(group).map((person) => person.id)),
          added,
        )
      ).changes
    : [];
  const profiles = new Set([...group.profiles.keys(), ...added.map((person) => person.id)]);
  const changes: RecordChange[] = [
    ...attendance.filter((change) => change.target.kind !== "division"),
    {
      op: "put",
      target: { kind: "division", groupId: group.groupId },
      expected: group.division.version,
      value: encodeDivision(division, group, profiles),
    },
  ];
  await db.store.transact({
    fence: group.fence,
    guards: requiredGuardsForChanges(group, changes, true),
    changes,
  });
  return db.refresh(group.groupId);
}

function restoreDivision(row: DivisionRecord, people: Student[]): Division {
  const students = new Map(people.map((person) => [person.id, person]));
  if (row.status === "realized")
    for (const person of row.captured ?? [])
      students.set(person.participantId, {
        id: person.participantId,
        name: person.displayName,
        label: person.label,
        ...(person.guest && { temporary: true }),
      });
  return {
    mode: row.mode ?? "count",
    count: row.count ?? (row.status === "realized" && row.mode === "count" ? row.value : 4),
    size: row.size ?? (row.status === "realized" && row.mode === "size" ? row.value : 2),
    teams:
      row.status === "empty"
        ? []
        : row.teams.map((team, index) => ({
            teamId: team.teamId,
            name: team.name ?? `Drużyna ${index + 1}`,
            color: team.color ?? index,
            members: team.participantIds.map((id) => students.get(id)!),
          })),
    locked: row.status === "realized" ? [...row.pins] : [],
  };
}

/** An existing draw follows attendance, but new permanent members wait for roster refresh. */
export function divisionRoster(group: GroupSnapshot) {
  const roster = sessionRoster(group);
  const row = group.division.value;
  if (row.status === "empty") return roster;
  const known = new Set([...roster.excluded, ...row.teams.flatMap((team) => team.participantIds)]);
  roster.students = roster.students.filter((person) => person.temporary || known.has(person.id));
  for (const person of row.captured ?? []) {
    if (person.guest || group.profiles.has(person.participantId)) continue;
    roster.students.push({
      id: person.participantId,
      name: person.displayName,
      label: person.label,
    });
    roster.excluded.push(person.participantId);
  }
  return roster;
}

export function decodeDivision(group: GroupSnapshot, roster = divisionRoster(group)) {
  const division = restoreDivision(group.division.value, roster.students);
  const retained = division.teams.flatMap((team) =>
    team.members.filter((person) => !group.profiles.has(person.id) && !person.temporary),
  );
  const excluded = new Set(roster.excluded);
  updateDivisionAttendance(division, [
    ...roster.students.filter((s) => !excluded.has(s.id)),
    ...retained,
  ]);
  return division;
}

export function decodeCopy({ division, people }: TeamSnapshot) {
  return restoreDivision(
    division,
    people.map(({ participantId, displayName, label, guest }) => ({
      id: participantId,
      name: displayName,
      label,
      ...(guest && { temporary: true }),
    })),
  );
}
