import { atTimerStart } from "../../cyk/timing.ts";
import { quickTeams } from "../../gramy/draft.ts";
import { cabinetCommand, type CabinetAction } from "./cabinet-actions.ts";
import { lessonCommand, lessonRow, type LessonAction } from "./lesson-actions.ts";
import { createClass, pupilRow, type ClassAction } from "./class-actions.ts";
import { sameJson, type TeachingData } from "../../../app/teaching-documents.ts";
import type { Binding, PendingBatch } from "../../../app/pending-edits.ts";
import type { Snapshot } from "./rows.ts";

/** A fresh enrollment ID isolates repeated logins, even on the same origin. */
export interface Enrollment extends Binding {
  origin: string;
  deviceId: string;
  enrollmentId: string;
}
export interface Replica {
  scope: Enrollment;
  rows: Snapshot;
  blocked?: string;
  unsupported?: boolean;
  advanceRetry?: { revision: number; after: number };
  rejected?: { id: string; action?: Action; when: string }[];
  restore?: { mutationId: string; body: string };
}
export interface ScoreAction {
  kind: "score";
  index: number;
  side: 0 | 1;
  delta: -1 | 1;
}
export type MatchAction =
  ScoreAction | { kind: "startMatch" | "finishMatch"; index: number; court: number };
export type TimerAction = {
  kind: "timer";
  command: "start" | "pause" | "reset" | "advance" | "settings";
};
export type Action =
  | MatchAction
  | TimerAction
  | ClassAction
  | LessonAction
  | CabinetAction
  | { kind: "quickMatch" | "groupSettings" }
  | { kind: "draw" }
  | { kind: "turn"; setId: string };
export interface Attempt {
  operation:
    | "teaching/gramy/quick-match"
    | "teaching/sklady/settings"
    | "teaching/gramy/score"
    | "teaching/gramy/start"
    | "teaching/gramy/finish"
    | "teaching/losik/draw"
    | "teaching/cyk/command"
    | "teaching/cyk/settings"
    | "teaching/ocenomat/turn"
    | "classes/create"
    | "classes/delete"
    | "classes/rename-pupil"
    | NonNullable<
        ReturnType<typeof lessonCommand> | ReturnType<typeof cabinetCommand>
      >["operation"];
  body: string;
  retries: number;
}

/** Rendering a tool lazily materializes its implicit library. It is not a teaching edit. */
export function withoutViewDefaults(before: TeachingData, next: TeachingData) {
  const { workspace } = next;
  for (const [id, session] of Object.entries(workspace.lockerSessions ?? {})) {
    if (
      !before.workspace.lockerSessions?.[id] &&
      sameJson(session, {
        roundId: session.roundId,
        rosterKey: "",
        students: [],
        mode: "single",
        drawn: [],
        queue: [],
        served: [],
        current: "",
      })
    )
      delete workspace.lockerSessions?.[id];
  }
  if (!before.workspace.lockerSessions && !Object.keys(workspace.lockerSessions ?? {}).length)
    delete workspace.lockerSessions;
  for (const tool of ["gramy", "losik", "sklady"] as const) {
    if (
      workspace.activities &&
      !before.workspace.activities?.[tool] &&
      sameJson(workspace.activities[tool], { active: { id: "initial", name: "" }, saved: [] })
    )
      delete workspace.activities[tool];
  }
  if (!before.workspace.activities && !Object.keys(workspace.activities ?? {}).length)
    delete workspace.activities;
}

function target(
  rows: Snapshot,
  lessonId: string,
  index: number,
  scoring = true,
  queue: PendingBatch[] = [],
) {
  const schedule = rows.schedules.find(
    (r) => r.key.tool === "gramy" && r.key.lessonId === lessonId,
  );
  if (!schedule?.value || (scoring && !schedule.value.score) || schedule.value.stage !== "live")
    return;
  const match = rows.matches.find(
    (r) =>
      r.key.tool === "gramy" &&
      r.key.lessonId === lessonId &&
      r.key.scheduleId === schedule.key.scheduleId &&
      r.position === index,
  );
  if (!match?.value || match.value.done) return;
  if (!scoring || match.value.started) return match;
  if (
    queue.some(({ attempt }) => {
      if (attempt?.operation !== "teaching/gramy/start") return false;
      const { change } = JSON.parse(attempt.body);
      return (
        change.lessonId === lessonId &&
        change.scheduleId === match.key.scheduleId &&
        change.matchId === match.key.rowId
      );
    })
  )
    return match;
}

/** Capture the submitted action and its displayed row revisions before splitting the local save. */
export function prepareAttempt(
  replica: Replica,
  mutationId: string,
  before: TeachingData,
  next: TeachingData,
  action?: Action,
  queue: PendingBatch[] = [],
): Attempt | undefined {
  if (!action) return;
  const { workspaceId, generation, deviceId } = replica.scope;
  const { rows } = replica;
  const base = { workspaceId, generation, deviceId, mutationId, baseCursor: rows.cursor };
  const attempt = (operation: Attempt["operation"], fields: object): Attempt => ({
    operation,
    retries: 0,
    body: JSON.stringify({ ...base, ...fields }),
  });
  const { workspace } = next;
  switch (action.kind) {
    case "classForm":
      return;
    case "createClass":
      return attempt("classes/create", createClass(rows, action.entry));
    case "deleteClass": {
      const row = rows.classes.find((row) => row.value?.sourceId === action.classId);
      if (row?.value?.archived)
        return attempt("classes/delete", { classId: row.key, expectedRevision: row.revision });
      return;
    }
    case "renamePupil": {
      const row = pupilRow(rows, action);
      if (row)
        return attempt("classes/rename-pupil", {
          ...row.key,
          name: action.name,
          expectedRevision: row.revision,
        });
      return;
    }
    case "cabinet": {
      const { setId } = action;
      // Shuffle deletes the server turn session. Never drop a configured roster with it.
      if (action.edit === "shuffle" && before.workspace.lockerSessions?.[setId]) return;
      const command = cabinetCommand(
        rows,
        action,
        before.ocenomat.machines.find((m) => m.id === setId),
        next.ocenomat.machines.find((m) => m.id === setId),
        [...queue]
          .reverse()
          .find(
            (batch) =>
              batch.action?.kind === "cabinet" &&
              batch.action.setId === setId &&
              ["create", "shuffle"].includes(batch.action.edit),
          ),
      );
      if (command)
        return attempt(command.operation, {
          expectedRevision: command.expectedRevision,
          change: command.change,
        });
      return;
    }
    case "quickMatch": {
      const lesson = lessonRow(rows, "gramy", before.workspace);
      const { game } = before.workspace;
      if (
        !lesson ||
        game.stage !== "setup" ||
        game.teams.length ||
        !sameJson({ ...before.workspace, game: { ...game, teams: quickTeams() } }, workspace)
      )
        return;
      const { lessonId } = lesson.key;
      const schedule = rows.schedules.find(
        (row) => row.key.tool === "gramy" && row.key.lessonId === lessonId,
      );
      if (!schedule || schedule.value?.stage !== "setup") return;
      const teams = workspace.game.teams.map(({ name, color }) => ({
        teamId: crypto.randomUUID(),
        name,
        color,
      }));
      return attempt("teaching/gramy/quick-match", {
        expectedRevision: schedule.revision,
        change: { lessonId, scheduleId: schedule.key.scheduleId, teams },
      });
    }
    case "groupSettings": {
      const lesson = lessonRow(rows, "sklady", before.workspace);
      const { mode, count, size } = workspace.groups;
      const groups = { ...before.workspace.groups, mode, count, size };
      if (!lesson || !sameJson({ ...before.workspace, groups }, workspace)) return;
      const { lessonId } = lesson.key;
      const division = rows.divisions.find(
        (row) => row.key.tool === "sklady" && row.key.lessonId === lessonId,
      );
      if (!division) return;
      return attempt("teaching/sklady/settings", {
        expectedRevision: division.revision,
        change: { lessonId, mode, count, size },
      });
    }
    case "draw": {
      const lesson = lessonRow(rows, "losik", before.workspace);
      if (!lesson || lesson !== lessonRow(rows, "losik", workspace)) return;
      const { lessonId } = lesson.key;
      const draw = rows.draws.find((r) => r.key.tool === "losik" && r.key.lessonId === lessonId);
      if (!draw || !sameJson({ ...before.workspace, picker: workspace.picker }, workspace)) return;
      const { mode, queue, current, served, drawn } = workspace.picker;
      return attempt("teaching/losik/draw", {
        expectedRevision: draw.revision,
        change: { lessonId, progress: { mode, queue, current, served, drawn } },
      });
    }
    case "turn": {
      const owner = rows.sets.find((r) => r.value?.id === action.setId);
      const turn = rows.turns.find((r) => r.key.setId === owner?.key.setId);
      const session = workspace.lockerSessions?.[action.setId];
      const original = before.workspace.lockerSessions?.[action.setId];
      if (!turn || !session || !original) return;
      const { mode, queue, current, served, drawn } = session;
      const progress = { mode, queue, current, served, drawn };
      const lockerSessions = {
        ...before.workspace.lockerSessions,
        [action.setId]: { ...original, ...progress },
      };
      if (!sameJson({ ...before.workspace, lockerSessions }, workspace)) return;
      return attempt("teaching/ocenomat/turn", {
        expectedRevision: turn.revision,
        change: { ...turn.key, progress },
      });
    }
    case "timer": {
      if (!sameJson({ ...before.workspace, timer: workspace.timer }, workspace)) return;
      const expectedRevision = rows.timers[0].revision;
      const { mode, work, workSeconds, rest, restSeconds, rounds, sound } = workspace.timer;
      if (action.command !== "settings")
        return attempt("teaching/cyk/command", {
          expectedRevision,
          change: { action: action.command },
        });
      if (!atTimerStart(workspace.timer)) return;
      return attempt("teaching/cyk/settings", {
        expectedRevision,
        change: { mode, work, workSeconds, rest, restSeconds, rounds, sound: sound !== false },
      });
    }
    case "score":
    case "startMatch":
    case "finishMatch": {
      const { index } = action;
      const lesson = lessonRow(rows, "gramy", before.workspace);
      if (!lesson || lesson !== lessonRow(rows, "gramy", workspace)) return;
      const row = target(rows, lesson.key.lessonId, index, action.kind === "score", queue);
      if (!row) return;
      const { lessonId, scheduleId, rowId: matchId } = row.key;
      const expectedRevision = row.revision;
      const fixture = { lessonId, scheduleId, matchId };
      const expected = structuredClone(before);
      const match = expected.workspace.game.matches[index];
      if (!match || match.done) return;
      const team = (position: number) =>
        rows.teams.find(
          (r) => r.key.tool === "gramy" && r.key.lessonId === lessonId && r.position === position,
        )?.key.rowId;
      if (team(match.a) !== row.value?.teamAId || team(match.b) !== row.value?.teamBId) return;
      if (action.kind === "startMatch") {
        if (match.started || !workspace.game.matches[index].clock.ends) return;
        return attempt("teaching/gramy/start", {
          expectedRevision,
          change: { ...fixture, court: action.court },
        });
      }
      if (!match.started) return;
      if (action.kind === "finishMatch")
        return attempt("teaching/gramy/finish", { expectedRevision, change: fixture });
      if (action.kind !== "score") return;
      const { side, delta } = action;
      match.score[side] += delta;
      if (!sameJson(expected, next)) return;
      return attempt("teaching/gramy/score", {
        expectedRevision,
        change: { ...fixture, side, delta },
      });
    }
    default: {
      const command = lessonCommand(rows, action, before.workspace, workspace);
      if (command) {
        const draw =
          command.operation === "teaching/lessons/attendance" && command.change.tool === "losik"
            ? rows.draws.find((row) => row.key.lessonId === command.change.lessonId)
            : undefined;
        return attempt(command.operation, {
          baseCursor: Math.max(rows.cursor, draw?.revision ?? 0),
          expectedRevision: command.expectedRevision,
          change: command.change,
        });
      }
    }
  }
}

/** A definitive revisionConflict, never a lost reply, permits another adjustment after a pull. */
export function retryScore(attempt: Attempt, previous: Snapshot, current: Snapshot) {
  if (attempt.operation !== "teaching/gramy/score" || attempt.retries >= 3) return;
  const request = JSON.parse(attempt.body);
  const { lessonId, scheduleId, matchId, side, delta } = request.change;
  const old = previous.matches.find(
    (r) =>
      r.key.lessonId === lessonId && r.key.scheduleId === scheduleId && r.key.rowId === matchId,
  );
  if (!old?.value || old.position === undefined) return;
  const row = target(current, lessonId, old.position);
  if (
    !row?.value ||
    !sameJson(old.key, row.key) ||
    row.value.teamAId !== old.value.teamAId ||
    row.value.teamBId !== old.value.teamBId ||
    row.revision <= request.expectedRevision ||
    row.value.score[side] + delta < 0 ||
    !Number.isSafeInteger(row.value.score[side] + delta)
  )
    return;
  const mutationId = crypto.randomUUID();
  return {
    mutationId,
    attempt: {
      ...attempt,
      retries: attempt.retries + 1,
      body: JSON.stringify({
        ...request,
        mutationId,
        baseCursor: current.cursor,
        expectedRevision: row.revision,
      }),
    },
  };
}
