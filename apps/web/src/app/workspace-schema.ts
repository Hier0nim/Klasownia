import * as v from "valibot";

/** Whole numbers used in saves. @param min Minimum. @param max Maximum. */
const integer = (min = 0, max = Number.MAX_SAFE_INTEGER) =>
  v.pipe(v.number(), v.safeInteger(), v.minValue(min), v.maxValue(max));

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const flag = v.optional(v.boolean());

const student = v.looseObject({
  id,
  name: v.string(),
  label: v.optional(integer(1)),
  temporary: flag,
  absent: flag,
});
const students = v.array(student);
export const roster = v.looseObject({
  classId: v.string(),
  label: v.string(),
  students,
  excluded: v.array(id),
});
const savedClass = v.looseObject({ id, name: v.string(), students, archived: flag });
const clock = v.looseObject({ seconds: integer(), left: integer(), ends: integer() });
const team = v.looseObject({
  teamId: v.optional(id),
  name: v.string(),
  members: students,
  color: v.optional(integer()),
});
/** Largest match score that can round-trip through a save as an exact integer. */
export const maxMatchScore = Number.MAX_SAFE_INTEGER;
const matchScore = integer(0, maxMatchScore);
const fixture = v.looseObject({
  a: integer(),
  b: integer(),
  slot: integer(1),
  court: integer(1),
  score: v.strictTuple([matchScore, matchScore]),
  clock,
  done: v.boolean(),
  started: v.boolean(),
  resumeOnSession: flag,
  teams: v.optional(v.strictTuple([team, team])),
});

export const tournament = v.pipe(
  v.looseObject({
    teams: v.array(team),
    matches: v.array(fixture),
    courts: integer(1, 12),
    duration: integer(1, 240),
    minutes: integer(1, 90),
    change: integer(0, 30),
    score: v.boolean(),
    stage: v.picklist(["setup", "live", "paused", "finished"]),
    courtChoices: v.optional(v.record(v.string(), integer())),
  }),
  v.check(
    ({ teams, matches, courts, courtChoices }) =>
      matches.every(
        ({ a, b, court, started, done, clock, score, resumeOnSession }) =>
          a !== b &&
          a < teams.length &&
          b < teams.length &&
          court <= courts &&
          (started ||
            done ||
            (!resumeOnSession &&
              !clock.ends &&
              clock.left === clock.seconds &&
              !score.some(Boolean))),
      ) &&
      Object.entries(courtChoices ?? {}).every(([key, index]) => {
        const court = Number(key);
        return Number.isInteger(court) && court >= 1 && court <= courts && index < matches.length;
      }),
  ),
);

const picker = v.looseObject({
  mode: v.picklist(["single", "queue"]),
  drawn: v.array(id),
  queue: v.array(id),
  current: v.string(),
  served: v.array(id),
});
export const lockerSession = v.looseObject({
  ...picker.entries,
  roundId: id,
  rosterKey: v.string(),
  rosterLabel: v.optional(v.string()),
  students,
  roster: v.optional(students),
  guests: v.optional(students),
});
const division = v.looseObject({
  mode: v.picklist(["count", "size"]),
  count: integer(1, 40),
  size: integer(1, 60),
  teams: v.array(team),
  locked: v.array(id),
});
const seconds = integer(0, 59);
const timer = v.pipe(
  v.looseObject({
    mode: v.picklist(["single", "interval"]),
    work: integer(0, 120),
    workSeconds: seconds,
    rest: integer(0, 60),
    restSeconds: seconds,
    rounds: integer(1, 30),
    round: integer(1),
    phase: v.picklist(["work", "rest"]),
    clock,
    sound: flag,
    finished: flag,
  }),
  v.check(({ round, rounds }) => round <= rounds),
);

export const activityHeader = v.object({ id, name: v.string() });
const activityFields = v.object({
  ...activityHeader.entries,
  roster: v.optional(roster),
  archived: flag,
});

/** Check an activity list without accepting duplicate IDs. @param data Tool-specific lesson schema. */
function activityIndex<Data extends v.GenericSchema>(data: Data) {
  const saved = v.object({ ...activityFields.entries, data });
  return v.pipe(
    v.object({ active: activityHeader, saved: v.array(saved) }),
    v.check(
      ({ active, saved }) =>
        new Set([active.id, ...saved.map((lesson) => lesson.id)]).size === saved.length + 1,
    ),
  );
}

export const workspaceSchema = v.object({
  classes: v.pipe(
    v.array(savedClass),
    v.check((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length),
  ),
  sources: v.record(v.string(), roster),
  picker,
  groups: division,
  game: tournament,
  timer,
  lockerSessions: v.optional(v.record(v.string(), lockerSession)),
  activities: v.optional(
    v.strictObject({
      losik: v.optional(activityIndex(picker)),
      sklady: v.optional(activityIndex(division)),
      gramy: v.optional(activityIndex(tournament)),
    }),
  ),
  teamDestination: v.optional(id),
});

export type Workspace = v.InferOutput<typeof workspaceSchema>;
export type Student = v.InferOutput<typeof student>;
export type SavedClass = v.InferOutput<typeof savedClass>;
export type Roster = v.InferOutput<typeof roster>;
export type Clock = v.InferOutput<typeof clock>;
export type Team = v.InferOutput<typeof team>;
export type Fixture = v.InferOutput<typeof fixture>;
export type Tournament = v.InferOutput<typeof tournament>;
export type Picker = v.InferOutput<typeof picker>;
export type LockerSession = v.InferOutput<typeof lockerSession>;
export type Division = v.InferOutput<typeof division>;
export type Timer = v.InferOutput<typeof timer>;
export type ActivityHeader = v.InferOutput<typeof activityHeader>;
export type ThemePreference = "light" | "dark";
export type SavedActivity<Data> = v.InferOutput<typeof activityFields> & { data: Data };
