import type { Workspace } from "../../../app/workspace-schema.ts";
import type { ActivityTool } from "../../activities/model.ts";
import type { Snapshot } from "./rows.ts";
import { sameJson } from "../../../app/teaching-documents.ts";

export type LessonAction =
  | { kind: "attendance" | "refresh" | "participants" | "teams"; tool: ActivityTool }
  | { kind: "archive" | "deleteLesson" | "select" | "rename"; tool: ActivityTool; id: string };

/** Local selection can be ahead of the last server selection while offline. */
export function lessonRow(
  rows: Snapshot,
  tool: ActivityTool,
  state: Workspace,
  id = state.activities?.[tool]?.active.id ?? "initial",
) {
  const matches = rows.lessons.filter((row) => row.key.tool === tool && row.value?.id === id);
  if (matches.length === 1) return matches[0];
}

/** Actions on one saved lesson never mutate its original class or a sibling copy. */
export function lessonCommand(
  rows: Snapshot,
  action: LessonAction,
  before: Workspace,
  after: Workspace,
) {
  const { tool } = action;
  const selection = rows.selections.find((row) => row.key === tool);
  if (!selection?.value) return;
  const id = "id" in action ? action.id : (before.activities?.[tool]?.active.id ?? "initial");
  const lesson = lessonRow(rows, tool, before, id);
  if (!lesson) return;
  const { lessonId } = lesson.key;
  const expectedRevision = lesson.revision;
  const key = { tool, lessonId };
  const active = lesson === lessonRow(rows, tool, before);
  const library = after.activities?.[tool];
  const record = library?.saved.find((item) => item.id === id);
  switch (action.kind) {
    case "rename": {
      const name = active ? library?.active.name : record?.name;
      if (selection.value.hasLibrary && name !== undefined)
        return {
          operation: "teaching/lessons/rename",
          expectedRevision,
          change: { ...key, name },
        } as const;
      return;
    }
    case "archive":
      if (!active && record)
        return {
          operation: "teaching/lessons/archive",
          expectedRevision,
          change: { ...key, archived: !!record.archived },
        } as const;
      return;
    case "deleteLesson":
      if (!active && lesson.value?.archived)
        return { operation: "teaching/lessons/delete", expectedRevision, change: key } as const;
      return;
    case "select": {
      const previous = lessonRow(rows, tool, before);
      if (
        !previous ||
        previous === lesson ||
        library?.active.id !== id ||
        !library.saved.some((item) => item.id === previous.value?.id) ||
        (tool === "gramy" && before.game.stage === "live")
      )
        return;
      return {
        operation: "teaching/lessons/select",
        expectedRevision: selection.revision,
        change: { ...key, lessonRevision: lesson.revision, previousRevision: previous.revision },
      } as const;
    }
  }
  if (!active) return;
  const original = before.sources[tool],
    roster = after.sources[tool];
  if (action.kind === "teams") {
    const old = tool === "gramy" ? before.game.teams : before.groups.teams;
    const teams = tool === "gramy" ? after.game.teams : after.groups.teams;
    const renamed = teams.flatMap((team, index) => (team.name === old[index]?.name ? [] : [index]));
    const owners = rows.teams.filter((r) => r.key.tool === tool && r.key.lessonId === lessonId);
    if (renamed.length === 1) {
      const index = renamed[0],
        row = owners.find((r) => r.position === index);
      const expected = structuredClone(before);
      const dest = tool === "gramy" ? expected.game.teams : expected.groups.teams;
      if (!row || !dest[index]) return;
      const name = teams[index].name;
      dest[index].name = name;
      if (sameJson(expected, after))
        return {
          operation: "teaching/teams/rename",
          expectedRevision: row.revision,
          change: { ...key, teamId: row.key.rowId, name },
        } as const;
    }
    if (
      tool !== "sklady" ||
      !sameJson({ ...before, groups: { ...before.groups, locked: after.groups.locked } }, after)
    )
      return;
    const added = after.groups.locked.filter((id) => !before.groups.locked.includes(id));
    const removed = before.groups.locked.filter((id) => !after.groups.locked.includes(id));
    if (added.length + removed.length !== 1) return;
    const pin = rows.pins.find((row) => row.key.lessonId === lessonId && row.value === removed[0]);
    if (pin)
      return {
        operation: "teaching/sklady/unpin",
        expectedRevision: pin.revision,
        change: { lessonId, pinId: pin.key.rowId },
      } as const;
    const members = rows.members.filter(
      (row) => row.key.tool === tool && row.key.lessonId === lessonId && row.value?.id === added[0],
    );
    if (members.length === 1) {
      const { rowId: memberId, teamId } = members[0].key;
      return {
        operation: "teaching/sklady/pin",
        expectedRevision: members[0].revision,
        change: { lessonId, teamId, memberId, pinId: crypto.randomUUID() },
      } as const;
    }
    return;
  }
  if (!original || !roster) return;
  if (
    tool === "sklady" &&
    action.kind !== "participants" &&
    (before.groups.teams.length || before.groups.locked.length)
  )
    return;
  const people = rows.participants.filter(
    (r) => r.key.tool === tool && r.key.lessonId === lessonId,
  );
  if (action.kind === "refresh") {
    const parent = rows.classes.find((row) => row.value?.sourceId === roster.classId);
    if (!parent) return;
    const addedParticipantIds = roster.students
      .filter((student) => !people.some((p) => p.value?.id === student.id))
      .map(() => crypto.randomUUID());
    return {
      operation: "teaching/lessons/refresh",
      expectedRevision,
      change: { ...key, classId: parent.key, classRevision: parent.revision, addedParticipantIds },
    } as const;
  }
  const attendance = action.kind === "attendance";
  const changed = roster.students.filter((student) =>
    attendance
      ? original.excluded.includes(student.id) !== roster.excluded.includes(student.id)
      : original.students.find((item) => item.id === student.id)?.name !== student.name,
  );
  if (changed.length !== 1) return;
  const student = changed[0];
  const target = people.filter((row) => row.value?.id === student.id);
  if (target.length !== 1) return;
  const participant = { ...key, participantId: target[0].key.rowId };
  const revision = target[0].revision;
  if (attendance && sameJson(original.students, roster.students))
    return {
      operation: "teaching/lessons/attendance",
      expectedRevision: revision,
      change: { ...participant, absent: roster.excluded.includes(student.id) },
    } as const;
  if (
    !attendance &&
    sameJson({ ...before, sources: { ...before.sources, [tool]: roster } }, after) &&
    sameJson(roster, {
      ...original,
      students: original.students.map((item) =>
        item.id === student.id ? { ...item, name: student.name } : item,
      ),
    })
  )
    return {
      operation: "teaching/lessons/rename-participant",
      expectedRevision: revision,
      change: { ...participant, name: student.name },
    } as const;
}
