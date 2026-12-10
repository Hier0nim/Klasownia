import type { Division, Student, Team } from "../../app/workspace-schema.ts";
import { shuffle } from "../losik/turns.ts";

/** Cap the group count at the number of participants. @param groups Settings. @param total Present students. */
export function groupCount(groups: Division, total: number) {
  return Math.min(total, groups.mode === "size" ? Math.ceil(total / groups.size) : groups.count);
}

/** Draw balanced teams. @param groups Current division and locked placements. @param students Present students. */
export function drawDivision(groups: Division, students: Student[]) {
  const count = groupCount(groups, students.length);
  if (!count) return false;
  const assignments = new Map(
    groups.teams.flatMap((team, index) => team.members.map((member) => [member.id, index])),
  );
  const teams: Team[] = Array.from({ length: count }, (_, index) => ({
    name: groups.teams[index]?.name || "Drużyna " + (index + 1),
    color: groups.teams[index]?.color ?? index,
    members: [],
  }));
  const remaining = [];
  for (const student of shuffle(students)) {
    const index = assignments.get(student.id);
    if (index !== undefined && groups.locked.includes(student.id) && teams[index])
      teams[index].members.push(student);
    else remaining.push(student);
  }
  for (const student of remaining) {
    teams
      .reduce((first, team) => (team.members.length < first.members.length ? team : first))
      .members.push(student);
  }
  groups.teams = teams;
  groups.locked = groups.locked.filter(
    (key) =>
      students.some((student) => student.id === key) && (assignments.get(key) ?? count) < count,
  );
  return true;
}

/** Reconcile attendance without reshuffling teams. @param groups Existing division. @param present Present students. */
export function updateDivisionAttendance(groups: Division, present: Student[]) {
  if (!groups.teams.length) return;
  const names = new Map(present.map((student) => [student.id, student]));
  for (const team of groups.teams)
    team.members = team.members.flatMap((member) => {
      const presentMember = names.get(member.id);
      return presentMember ? [presentMember] : [];
    });
  const assigned = new Set(groups.teams.flatMap((team) => team.members.map((member) => member.id)));
  for (const student of present.filter((member) => !assigned.has(member.id))) {
    groups.teams
      .reduce((first, team) => (team.members.length < first.members.length ? team : first))
      .members.push(student);
  }
  groups.locked = groups.locked.filter((id) => names.has(id));
}
