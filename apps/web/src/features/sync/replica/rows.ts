import * as v from "valibot";
import type { Binding } from "../../../app/pending-edits.ts";
import { decodeWorkspace } from "../../../app/workspace-data.ts";
import { sameJson, type TeachingData } from "../../../app/teaching-documents.ts";
import { validateCabinetDocuments } from "../../ocenomat/model.ts";

export const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const uuid = v.pipe(
  v.string(),
  v.uuid(),
  v.notValue("00000000-0000-0000-0000-000000000000"),
);
export const headSchema = v.object({ workspaceId: uuid, generation: counter, cursor: counter });
const tool = v.picklist(["losik", "sklady", "gramy"]);
const lesson = { tool: v.union([tool, v.literal("source")]), lessonId: uuid };
const side = { ...lesson, rowId: uuid };
const schedule = { ...lesson, scheduleId: uuid };
const round = { setId: uuid, roundId: uuid };
const fields = v.record(v.string(), v.unknown());
const extensions = v.optional(fields);
const text = v.string();
const flag = v.boolean();
const name = { sourceId: text, name: text, extensions };
const position = v.pipe(v.number(), v.safeInteger());

// A deletion has no value. Leaf data is validated by the same schemas used for local saves.
function rows<K extends v.GenericSchema, V extends v.GenericSchema>(key: K, value: V) {
  return v.array(
    v.strictObject({
      key,
      revision: counter,
      deleted: flag,
      position: v.optional(position),
      value: v.optional(value),
    }),
  );
}
const tables = {
  classes: rows(uuid, v.strictObject({ ...name, archived: v.optional(flag) })),
  pupils: rows(
    v.strictObject({ classId: uuid, pupilId: uuid }),
    v.strictObject({ ...name, temporary: v.optional(flag), absent: v.optional(flag) }),
  ),
  layouts: rows(
    uuid,
    v.strictObject({
      hasActivities: flag,
      hasLockerSessions: flag,
      activeSetId: v.optional(uuid),
      teamDestination: v.optional(text),
    }),
  ),
  selections: rows(tool, v.strictObject({ lessonId: uuid, hasLibrary: flag })),
  lessons: rows(
    v.strictObject(lesson),
    v.strictObject({
      id: text,
      name: v.optional(text),
      archived: v.optional(flag),
      roster: v.optional(fields),
      extensions,
    }),
  ),
  participants: rows(v.strictObject(side), fields),
  draws: rows(v.strictObject(lesson), fields),
  divisions: rows(v.strictObject(lesson), fields),
  teams: rows(v.strictObject(side), fields),
  members: rows(v.strictObject({ ...side, teamId: uuid }), fields),
  pins: rows(v.strictObject(side), text),
  schedules: rows(v.strictObject(schedule), fields),
  matches: rows(
    v.strictObject({ ...schedule, rowId: uuid }),
    v.strictObject({
      teamAId: uuid,
      teamBId: uuid,
      slot: counter,
      court: counter,
      score: v.array(counter),
      clock: fields,
      done: flag,
      started: flag,
      resumeOnSession: v.optional(flag),
      teams: v.optional(v.array(fields)),
      extensions,
    }),
  ),
  choices: rows(v.strictObject({ ...schedule, court: counter }), uuid),
  sets: rows(
    v.strictObject({ setId: uuid }),
    v.strictObject({
      id: text,
      name: text,
      color: counter,
      demo: v.optional(flag, false),
      extensions,
    }),
  ),
  tasks: rows(v.strictObject({ setId: uuid, rowId: uuid }), v.looseObject({ id: text })),
  rounds: rows(v.strictObject(round), v.strictObject({ number: counter, extensions })),
  boxes: rows(
    v.strictObject({ ...round, rowId: uuid }),
    v.strictObject({ id: text, taskId: uuid, opened: flag, extensions }),
  ),
  turns: rows(
    v.strictObject(round),
    v.strictObject({
      firstBoxId: uuid,
      rosterKey: text,
      rosterLabel: v.optional(text),
      hasRoster: flag,
      hasGuests: flag,
      progress: fields,
      extensions,
    }),
  ),
  turnParticipants: rows(
    v.strictObject({ ...round, rowId: uuid }),
    v.strictObject({ listKind: v.picklist([0, 1, 2]), student: fields }),
  ),
  timers: rows(uuid, fields),
};
const snapshot = v.strictObject({ ...headSchema.entries, ...tables });
export type Snapshot = v.InferOutput<typeof snapshot>;

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Invalid teaching rows");
}

/** Apply only rows strictly newer than the last complete read, including payload-free tombstones. */
export function readSnapshot(input: unknown, scope: Binding, previous?: Snapshot) {
  const next = v.parse(snapshot, input);
  const after = previous?.cursor ?? 0;
  check(
    next.workspaceId === scope.workspaceId &&
      next.generation === scope.generation &&
      next.cursor >= after &&
      next.cursor > 0,
  );
  if (previous)
    check(previous.workspaceId === scope.workspaceId && previous.generation === scope.generation);
  let highest = after;
  for (const name of Object.keys(tables) as (keyof typeof tables)[]) {
    const received = next[name];
    const current = new Map<string, (typeof received)[number]>();
    for (const row of previous?.[name] ?? []) current.set(JSON.stringify(row.key), row);
    const seen = new Set<string>();
    for (const row of received) {
      const key = JSON.stringify(row.key);
      check(
        !seen.has(key) &&
          row.revision > after &&
          row.revision <= next.cursor &&
          row.deleted === (row.value === undefined),
      );
      seen.add(key);
      highest = Math.max(highest, row.revision);
      if (row.deleted) {
        check(previous);
        current.delete(key);
      } else current.set(key, row);
    }
    Object.assign(next, { [name]: Array.from(current.values()) });
  }
  if (previous) check(highest === next.cursor);
  return { rows: next, data: project(next) };
}

function only<T>(items: T[]) {
  check(items.length === 1);
  return items[0];
}
function ordered<T extends { position?: number }>(items: T[]) {
  check(
    items.every((row) => row.position !== undefined) &&
      new Set(items.map((row) => row.position)).size === items.length,
  );
  return items.sort((a, b) => a.position! - b.position!);
}
function expand<T extends { extensions?: Record<string, unknown> }>(value: T) {
  const { extensions, ...rest } = value;
  return { ...extensions, ...rest };
}

/** Resolve scoped references, never pasted names or participant IDs. Reject orphaned children. */
function project(s: Snapshot): TeachingData {
  const used = new Set<object>();
  function take<T extends { value?: unknown }>(row: T) {
    check(!used.has(row) && row.value !== undefined);
    used.add(row);
    return row.value as NonNullable<T["value"]>;
  }
  const layout = take(only(s.layouts));
  check(s.layouts[0].key === s.workspaceId && only(s.timers).key === s.workspaceId);
  const classes = ordered(s.classes).map((row) => {
    const { sourceId, ...entry } = expand(take(row));
    const students = ordered(s.pupils.filter((p) => p.key.classId === row.key)).map((p) => {
      const { sourceId, ...student } = expand(take(p));
      return { ...student, id: sourceId };
    });
    return { ...entry, id: sourceId, students };
  });
  const activities: Record<string, unknown> = {};
  const sources: Record<string, unknown> = Object.create(null);
  const workspace: Record<string, unknown> = {
    classes,
    sources,
    timer: take(s.timers[0]),
    teamDestination: layout.teamDestination,
  };
  if (layout.hasActivities) workspace.activities = activities;
  for (const kind of ["losik", "sklady", "gramy", "source"] as const) {
    const lessons = s.lessons.filter((row) => row.key.tool === kind);
    const selection =
      kind !== "source" ? take(only(s.selections.filter((row) => row.key === kind))) : undefined;
    if (selection)
      check(
        only(lessons.filter((row) => row.position === undefined)).key.lessonId ===
          selection.lessonId,
      );
    const saved: unknown[] = [];
    const inactive = ordered(lessons.filter((row) => row.position !== undefined));
    for (const row of [...inactive, ...lessons.filter((row) => row.position === undefined)]) {
      const belongs = ({ key }: { key: { tool: string; lessonId: string } }) =>
        key.tool === kind && key.lessonId === row.key.lessonId;
      const { roster: header, ...entry } = expand(take(row));
      const roster = header && {
        ...header,
        students: ordered(s.participants.filter(belongs)).map(take),
      };
      if (kind === "source") {
        check(roster && !Object.hasOwn(sources, entry.id));
        sources[entry.id] = roster;
        continue;
      }
      check(selection && entry.name !== undefined);
      let data: unknown;
      if (kind === "losik") data = take(only(s.draws.filter(belongs)));
      else {
        const teamRows = ordered(s.teams.filter(belongs));
        const teams = teamRows.map((team) => ({
          ...take(team),
          members: ordered(
            s.members.filter((m) => belongs(m) && m.key.teamId === team.key.rowId),
          ).map(take),
        }));
        if (kind === "sklady")
          data = {
            ...take(only(s.divisions.filter(belongs))),
            teams,
            locked: ordered(s.pins.filter(belongs)).map(take),
          };
        else {
          const schedule = only(s.schedules.filter(belongs));
          const game = take(schedule);
          const scheduled = (r: (typeof s.matches)[number] | (typeof s.choices)[number]) =>
            belongs(r) && r.key.scheduleId === schedule.key.scheduleId;
          const fixtures = ordered(s.matches.filter(scheduled));
          const teamIndex = (id: string) => teamRows.findIndex((t) => t.key.rowId === id);
          const matches = fixtures.map((match) => {
            const { teamAId, teamBId, ...value } = expand(take(match));
            return { ...value, a: teamIndex(teamAId), b: teamIndex(teamBId) };
          });
          const courtChoices =
            game.courtChoices !== undefined
              ? Object.fromEntries(
                  s.choices.filter(scheduled).map((choice) => {
                    const id = take(choice);
                    return [choice.key.court, fixtures.findIndex((m) => m.key.rowId === id)];
                  }),
                )
              : undefined;
          data = { ...game, teams, matches, courtChoices };
        }
      }
      if (row.key.lessonId !== selection.lessonId) {
        check(selection.hasLibrary);
        saved.push({ ...entry, data, roster });
        continue;
      }
      if (roster) sources[kind] = roster;
      workspace[{ losik: "picker", sklady: "groups", gramy: "game" }[kind]] = data;
      if (selection.hasLibrary) {
        check(layout.hasActivities);
        activities[kind] = { active: entry, saved };
      } else check(entry.id === "initial" && entry.name === "");
    }
  }
  const sessions: Record<string, unknown> = Object.create(null);
  if (layout.hasLockerSessions) workspace.lockerSessions = sessions;
  function setName(id: string) {
    return only(s.sets.filter((r) => r.key.setId === id)).value!.id;
  }
  const machines = ordered(s.sets).map((set) => {
    const belongs = ({ key }: { key: { setId: string } }) => key.setId === set.key.setId;
    const entry = expand(take(set));
    const tasks = ordered(s.tasks.filter(belongs));
    const rounds = s.rounds.filter(belongs);
    let round = null;
    if (rounds.length) {
      const owner = only(rounds);
      const current = (
        row:
          (typeof s.boxes)[number] | (typeof s.turns)[number] | (typeof s.turnParticipants)[number],
      ) => belongs(row) && row.key.roundId === owner.key.roundId;
      const assignments = ordered(s.boxes.filter(current));
      const boxes = assignments.map((row) => {
        const box = expand(take(row));
        return {
          ...box,
          taskId: only(tasks.filter((task) => task.key.rowId === box.taskId)).value!.id,
        };
      });
      round = { ...expand(take(owner)), boxes };
      const turns = s.turns.filter(current);
      if (turns.length) {
        const { hasGuests, hasRoster, firstBoxId, progress, ...turn } = expand(take(only(turns)));
        check(layout.hasLockerSessions && assignments[0]?.key.rowId === firstBoxId);
        const list = (kind: number) =>
          ordered(s.turnParticipants.filter((p) => current(p) && p.value?.listKind === kind)).map(
            (p) => take(p).student,
          );
        sessions[entry.id] = {
          ...turn,
          ...progress,
          roundId: boxes[0].id,
          students: list(0),
          roster: hasRoster ? list(1) : undefined,
          guests: hasGuests ? list(2) : undefined,
        };
      }
    }
    return { ...entry, tasks: tasks.map(take), round };
  });
  check(
    used.size ===
      Object.keys(tables).reduce((count, name) => count + s[name as keyof typeof tables].length, 0),
  );
  const ocenomat = { machines, activeId: layout.activeSetId ? setName(layout.activeSetId) : null };
  const data = {
    workspace: decodeWorkspace(workspace),
    ocenomat: validateCabinetDocuments(ocenomat),
  };
  check(sameJson(data, { workspace, ocenomat }));
  return data;
}
