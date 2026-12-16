import type { Division, Student, Team } from "../../app/workspace-schema.ts";
import { shuffle } from "../losik/turns.ts";

/** Cap the group count at the number of participants. @param groups Settings. @param total Present students. */
export function groupCount(groups: Division, total: number) {
  return Math.min(total, groups.mode === "size" ? Math.ceil(total / groups.size) : groups.count);
}

/** Warn only when a present pupil has a pinned place on a team the redraw removes.
 * @param groups Proposed settings and existing placements. @param students Present pupils.
 */
export function dropsPinnedTeam(groups: Division, students: Student[]) {
  const count = groupCount(groups, students.length);
  if (!count || count >= groups.teams.length || !groups.locked.length) return false;
  const present = new Set(students.map(({ id }) => id));
  const pins = new Set(groups.locked);
  return groups.teams
    .slice(count)
    .some((team) => team.members.some(({ id }) => pins.has(id) && present.has(id)));
}

/** Place pinned pupils first, then fill the smallest teams in the supplied order.
 * @param groups Settings and existing placements. @param students Present pupils in roster or draw order.
 */
function allocate(groups: Division, students: Student[]) {
  const count = groupCount(groups, students.length);
  const teams: Team[] = Array.from({ length: count }, (_, index) => ({
    name: groups.teams[index]?.name || "Drużyna " + (index + 1),
    color: groups.teams[index]?.color ?? index,
    members: [],
  }));
  const pins = new Set(groups.locked);
  const places = new Map<string, number>();
  groups.teams.slice(0, count).forEach((team, index) => {
    for (const member of team.members) if (pins.has(member.id)) places.set(member.id, index);
  });
  const remaining: Student[] = [];
  const retained = new Set<string>();
  for (const student of students) {
    const index = places.get(student.id);
    if (index === undefined) remaining.push(student);
    else {
      teams[index].members.push(student);
      retained.add(student.id);
    }
  }
  for (const student of remaining) {
    teams
      .reduce((first, team) => (team.members.length < first.members.length ? team : first))
      .members.push(student);
  }
  return { teams, locked: groups.locked.filter((id) => retained.has(id)) };
}

/** Forecast team sizes without shuffling or changing saved placements.
 * @param groups Proposed settings and existing teams. @param students Present pupils.
 */
export function divisionPreview(groups: Division, students: Student[]) {
  const { teams } = allocate(groups, students);
  const sizes = teams.map((team) => team.members.length);
  return {
    count: sizes.length,
    min: sizes.length ? Math.min(...sizes) : 0,
    max: sizes.length ? Math.max(...sizes) : 0,
  };
}

/** Draw balanced teams. @param groups Current division and locked placements. @param students Present students. */
export function drawDivision(groups: Division, students: Student[]) {
  if (!students.length) return false;
  Object.assign(groups, allocate(groups, shuffle(students)));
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
