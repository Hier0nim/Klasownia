import type { PendingBatch } from "../../../app/pending-edits.ts";
import { sameJson } from "../../../app/teaching-documents.ts";
import type { Attempt } from "./commands.ts";
import type { Snapshot } from "./rows.ts";

type Table = Exclude<keyof Snapshot, "cursor" | "generation" | "workspaceId">;
interface Target {
  table: Table;
  key: unknown;
}

/** Identify the row a later action must wait for. Attendance also invalidates the draw. */
function target(attempt: Attempt): Target | undefined {
  const request = JSON.parse(attempt.body);
  const change = request.change ?? request;
  const { lessonId, tool, classId, pupilId, setId, roundId, scheduleId } = change;
  switch (attempt.operation) {
    case "classes/rename-pupil":
      return { table: "pupils", key: { classId, pupilId } };
    case "teaching/cyk/command":
    case "teaching/cyk/settings":
      return { table: "timers", key: request.workspaceId };
    case "teaching/sklady/settings":
      return { table: "divisions", key: { tool: "sklady", lessonId } };
    case "teaching/losik/draw":
      return { table: "draws", key: { tool: "losik", lessonId } };
    case "teaching/gramy/start":
    case "teaching/gramy/finish":
    case "teaching/gramy/score":
      return {
        table: "matches",
        key: { tool: "gramy", lessonId, scheduleId, rowId: change.matchId },
      };
    case "teaching/lessons/attendance":
      return tool === "losik"
        ? { table: "draws", key: { tool, lessonId } }
        : { table: "lessons", key: { tool, lessonId } };
    case "teaching/lessons/rename-participant":
      return { table: "participants", key: { tool, lessonId, rowId: change.participantId } };
    case "teaching/teams/rename":
      return { table: "teams", key: { tool, lessonId, rowId: change.teamId } };
    case "teaching/lessons/select":
      return { table: "selections", key: tool };
    case "teaching/lessons/rename":
    case "teaching/lessons/archive":
      return { table: "lessons", key: { tool, lessonId } };
    case "teaching/ocenomat/turn":
      return { table: "turns", key: { setId, roundId } };
    case "teaching/ocenomat/rename-task":
      return { table: "tasks", key: { setId, rowId: change.taskId } };
    case "teaching/ocenomat/open":
      return { table: "boxes", key: { setId, roundId, rowId: change.boxId } };
  }
}

/** Keep only our acknowledged rows while unrelated edits still overlay the last full pull.
 * The cursor stays pinned so the next delta still includes all intervening peer writes. */
export function retainReceipt(rows: Snapshot, incoming: Snapshot, receipt: number) {
  for (const table of ["teams", "divisions", "draws"] as const) {
    const confirmed = incoming[table].filter((row) => row.revision === receipt);
    if (!confirmed.length) continue;
    const kept = rows[table].filter(
      (row) => !confirmed.some((saved) => sameJson(saved.key, row.key)),
    );
    Object.assign(rows, { [table]: [...kept, ...confirmed] });
  }
}

/** New rows keep the UUIDs allocated by the original create, even after an offline reload. */
export function allocatedRows(rows: Snapshot, queue: PendingBatch[]) {
  const result = {
    ...rows,
    classes: [...rows.classes],
    pupils: [...rows.pupils],
    teams: [...rows.teams],
  };
  for (const { attempt } of queue) {
    if (attempt?.operation === "teaching/gramy/quick-match") {
      const { lessonId, teams } = JSON.parse(attempt.body).change;
      for (const [position, { teamId, name, color }] of teams.entries())
        result.teams.push({
          key: { tool: "gramy", lessonId, rowId: teamId },
          value: { name, color },
          position,
          revision: 0,
          deleted: false,
        });
    }
    if (attempt?.operation !== "classes/create") continue;
    const { classId, position, sourceId, name, pupils } = JSON.parse(attempt.body);
    result.classes.push({
      key: classId,
      position,
      revision: 0,
      deleted: false,
      value: { sourceId, name },
    });
    for (const pupil of pupils)
      result.pupils.push({
        key: { classId, pupilId: pupil.pupilId },
        revision: 0,
        deleted: false,
        value: { sourceId: pupil.sourceId, name: pupil.name },
      });
  }
  return result;
}

/** Link to the latest earlier writer of this row. Local revisions survive score retries. */
export function predecessor(queue: PendingBatch[], attempt?: Attempt) {
  if (!attempt) return;
  const wanted = target(attempt);
  if (!wanted) return;
  return [...queue].reverse().find(({ attempt: older }) => {
    if (!older) return false;
    if (
      wanted.table === "boxes" &&
      (older.operation === "teaching/ocenomat/create" ||
        older.operation === "teaching/ocenomat/shuffle")
    ) {
      const { change } = JSON.parse(older.body);
      const { setId, roundId, boxId } = JSON.parse(attempt.body).change;
      return (
        change.setId === setId &&
        (older.operation === "teaching/ocenomat/create"
          ? change.ids.roundId === roundId && change.ids.boxes?.includes(boxId)
          : change.roundId === roundId &&
            change.boxes.some((box: { boxId: string }) => box.boxId === boxId))
      );
    }
    if (older.operation === "teaching/gramy/quick-match" && wanted.table === "teams") {
      const { lessonId, teams } = JSON.parse(older.body).change;
      return teams.some(({ teamId }: { teamId: string }) =>
        sameJson(wanted.key, { tool: "gramy", lessonId, rowId: teamId }),
      );
    }
    if (older.operation === "classes/create" && wanted.table === "pupils") {
      const created = JSON.parse(older.body);
      return created.pupils.some((p: { pupilId: string }) =>
        sameJson(wanted.key, { classId: created.classId, pupilId: p.pupilId }),
      );
    }
    return sameJson(wanted, target(older));
  })?.localRevision;
}

/** Only a never-dispatched child of the acknowledged head can consume this receipt. */
export function advance(child: PendingBatch, rows: Snapshot, receipt: number) {
  if (!child.attempt || child.rejected || child.predecessor === undefined) return false;
  const wanted = target(child.attempt);
  if (!wanted) return false;
  const row = rows[wanted.table].find((r) => sameJson(r.key, wanted.key));
  if (!row || row.deleted || row.revision !== receipt) return false;
  const request = JSON.parse(child.attempt.body);
  if (wanted.table === "selections") {
    const { tool, lessonId } = request.change;
    const previous = rows.selections.find((r) => r.key === tool)?.value?.lessonId;
    const revision = (id: string) =>
      rows.lessons.find((r) => r.key.tool === tool && r.key.lessonId === id)?.revision;
    if (!previous || revision(previous) !== receipt) return false;
    request.change.previousRevision = receipt;
    if (revision(lessonId) === receipt) request.change.lessonRevision = receipt;
  }
  // Attendance writes the lesson and draw, but checks the unchanged participant separately.
  const attendance = child.attempt.operation === "teaching/lessons/attendance";
  child.baseCursor = receipt;
  child.attempt.body = JSON.stringify({
    ...request,
    baseCursor: receipt,
    expectedRevision: attendance ? request.expectedRevision : receipt,
  });
  delete child.predecessor;
  return true;
}
