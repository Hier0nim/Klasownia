import type {
  ActivityHeader,
  Roster,
  SavedActivity,
  SavedClass,
  Student,
  Workspace,
} from "../../app/workspace-schema.ts";

/** State keys for tools with multiple local activities. */
const payloadKeys = { losik: "picker", sklady: "groups", gramy: "game" } as const;
export type ActivityTool = keyof typeof payloadKeys;
type Payload<K extends ActivityTool> = Workspace[(typeof payloadKeys)[K]];
export type Activity<K extends ActivityTool = ActivityTool> = SavedActivity<Payload<K>>;
type ActivityIndex<K extends ActivityTool> = { active: ActivityHeader; saved: Activity<K>[] };
type Indexes = { [K in ActivityTool]?: ActivityIndex<K> };

/** Unknown route keys do not have a lesson library. @param key Current route or control value. */
export function isActivityTool(key: string | undefined): key is ActivityTool {
  return key !== undefined && Object.hasOwn(payloadKeys, key);
}

/** Initialize the index on first use. */
export function activityIndex<K extends ActivityTool>(state: Workspace, tool: K): ActivityIndex<K> {
  const indexes: Indexes = (state.activities ??= {});
  return (indexes[tool] ??= { active: { id: "initial", name: "" }, saved: [] });
}

/** Return the active snapshot, or look up a saved activity by ID. */
export function activityRecord<K extends ActivityTool>(state: Workspace, tool: K): Activity<K>;
export function activityRecord<K extends ActivityTool>(
  state: Workspace,
  tool: K,
  id: string,
): Activity<K> | undefined;
export function activityRecord<K extends ActivityTool>(
  state: Workspace,
  tool: K,
  id?: string,
): Activity<K> | undefined {
  const index = activityIndex(state, tool);
  if (id !== undefined && id !== index.active.id)
    return index.saved.find((record) => record.id === id);
  return { ...index.active, data: state[payloadKeys[tool]], roster: state.sources[tool] };
}

/** Switch the tool's data and roster together. @param keepCurrent Save the outgoing activity. */
export function activateActivity<K extends ActivityTool>(
  state: Workspace,
  tool: K,
  next: Activity<K>,
  keepCurrent: boolean,
) {
  const index = activityIndex(state, tool);
  if (index.active.id === next.id) return;
  const previous = activityRecord(state, tool);
  index.saved = index.saved.filter((record) => record.id !== next.id);
  if (keepCurrent) index.saved.unshift(previous);
  index.active = { id: next.id, name: next.name };
  state[payloadKeys[tool]] = next.data;
  if (next.roster) state.sources[tool] = next.roster;
  else delete state.sources[tool];
}

/** Labels for the three tools that keep more than one local activity. */
export const activityLabels = {
  losik: {
    title: "Losowania",
    create: "Nowe losowanie",
    defaultName: "Losowanie",
    empty: "Tutaj pojawią się Twoje losowania.",
  },
  sklady: {
    title: "Zapisane składy",
    create: "Nowy podział",
    defaultName: "Podział",
    empty: "Tutaj pojawią się Twoje podziały klasy.",
  },
  gramy: {
    title: "Rozgrywki",
    create: "Nowe rozgrywki",
    defaultName: "Rozgrywki",
    empty: "Tutaj pojawią się Twoje rozgrywki.",
  },
};

/** Use the class label or tool default when the lesson has no name. */
export function activityName(tool: ActivityTool, record: Activity) {
  return record.name || record.roster?.label || activityLabels[tool].defaultName;
}

/** Keep named work, roster snapshots, and lessons with drawn or entered teams. */
export function hasActivity(record: Activity) {
  return Boolean(
    record.roster?.label ||
    record.name ||
    record.roster?.students.length ||
    (Array.isArray(record.data.teams) && record.data.teams.length),
  );
}

/** Archiving takes precedence over a tournament's completed status. */
export function activitySection(tool: ActivityTool, record: Activity) {
  if (record.archived) return "archive";
  return tool === "gramy" && record.data.stage === "finished" ? "finished" : "current";
}

export type RosterEntry = { id?: string; name: string; students: Student[] };

/** Copy participants without changing their IDs so the lesson can track attendance independently. */
export function classRoster(entry: RosterEntry): Roster {
  return {
    classId: entry.id || "",
    label: entry.name,
    students: structuredClone(entry.students),
    excluded: [],
  };
}

/** Choose the roster for a new draw or division, never for a copy or replay.
 * @param filter Undefined follows the previous class, an empty string selects one-off lists.
 * Every other string is an explicit class ID, even "*".
 */
export function newLessonRoster(
  classes: SavedClass[],
  previous: Roster | undefined,
  filter?: string,
) {
  const classId = filter ?? previous?.classId;
  const entry = classes.find((item) => item.id === classId && !item.archived);
  if (entry)
    return classRoster({
      ...entry,
      students: entry.students.filter((student) => !student.temporary),
    });
  const reuseList = filter === undefined || (filter === "" && previous?.classId === "");
  if (!previous || !reuseList) return;
  return classRoster({
    name: previous.label,
    students: previous.students.filter((student) => !student.temporary),
  });
}

/** Offer only lessons visible on the first library tab. Never reuse a named draft. */
export function classLaunch(state: Workspace, tool: ActivityTool, classId: string) {
  const current = activityRecord(state, tool);
  const records = [current, ...activityIndex(state, tool).saved];
  if (
    records.some(
      (record) =>
        record.roster?.classId === classId &&
        hasActivity(record) &&
        activitySection(tool, record) === "current",
    )
  )
    return "library";
  return tool !== "gramy" && !hasActivity(current) ? "populate" : "create";
}

/** Summarize the saved progress shown in the lesson switcher. */
export function activityProgress(tool: ActivityTool, record: Activity) {
  const data = record.data;
  if (tool === "gramy") {
    const game = data as Payload<"gramy">;
    const status = { setup: "Szkic", live: "W toku", paused: "Wstrzymane", finished: "Zakończone" }[
      game.stage
    ];
    return (
      status +
      (game.matches.length
        ? " · Mecze " +
          game.matches.filter((match) => match.done).length +
          "/" +
          game.matches.length
        : "")
    );
  }
  if (tool === "sklady" && (data as Payload<"sklady">).teams.length)
    return "Drużyny: " + (data as Payload<"sklady">).teams.length;
  if (tool === "losik") {
    const picker = data as Payload<"losik">;
    if (picker.mode === "queue")
      return picker.queue.length ? "W kolejce: " + picker.queue.length : "Kolejka";
    if (picker.drawn.length) return "Wylosowani: " + picker.drawn.length;
  }
  return record.roster?.students.length ? "Uczestnicy: " + record.roster.students.length : "Szkic";
}

/** Copy the current division, including names, attendance and pinned places.
 * @param id New record ID.
 */
export function copyDivision(source: Activity<"sklady">, id: string, name: string) {
  return { ...structuredClone(source), id, name };
}

/** Return the originating game only while it is still the current draft.
 * @param origin ID of the Gramy draft that requested the teams.
 */
export function gameDraft(state: Workspace, origin?: string) {
  const record = activityRecord(state, "gramy");
  return origin === record.id && record.data.stage === "setup" ? record : null;
}
