import * as v from "valibot";
import {
  initialState as initialCabinets,
  validateCabinetDocuments,
} from "../features/ocenomat/model.ts";
import type { ParsedBackup } from "./backup.ts";
import { initialWorkspace, seedDemoRosters } from "./storage.ts";
import { decodeWorkspace, parseSavedJson, record } from "./workspace-data.ts";

export type TeachingData = Pick<ParsedBackup, "workspace" | "ocenomat">;

/** Revision of the last commit that changed this document, independent of its format version. */
export interface TeachingDocument {
  key: string;
  version: 1;
  revision: number;
  contents: string;
}

const tools = ["losik", "sklady", "gramy"] as const;
const payload = { losik: "picker", sklady: "groups", gramy: "game" } as const;
const ids = v.array(v.string());
const library = v.optional(v.strictObject({ active: v.string(), saved: ids }));
const indexSchema = v.strictObject({
  classes: ids,
  machines: ids,
  activeId: v.nullable(v.string()),
  activities: v.optional(v.strictObject({ losik: library, sklady: library, gramy: library })),
  lockerSessions: v.optional(ids),
  teamDestination: v.optional(v.string()),
  sources: v.record(v.string(), v.unknown()),
});

/** The index keeps order and selection, not copies of the editable records. */
export function splitDocuments({ workspace, ocenomat }: TeachingData) {
  const documents = new Map<string, string>();
  function add(key: string, value: unknown) {
    if (documents.has(key)) throw new Error("Duplicate teaching document");
    documents.set(key, stableJson(value));
  }
  const index: v.InferOutput<typeof indexSchema> = {
    classes: workspace.classes.map((entry) => entry.id),
    machines: ocenomat.machines.map((set) => set.id),
    activeId: ocenomat.activeId,
    activities: workspace.activities && {},
    lockerSessions: workspace.lockerSessions && Object.keys(workspace.lockerSessions),
    teamDestination: workspace.teamDestination,
    sources: { ...workspace.sources },
  };
  for (const entry of workspace.classes) add(`class:${entry.id}`, entry);
  for (const set of ocenomat.machines) add(`cabinet:${set.id}`, set);
  for (const [id, turns] of Object.entries(workspace.lockerSessions ?? {}))
    add(`locker:${id}`, turns);
  add("timer", workspace.timer);
  for (const tool of tools) {
    const activities = workspace.activities?.[tool];
    // Match activityIndex's first ID even before a tool has opened its library.
    const active = activities?.active ?? { id: "initial", name: "" };
    add(`${tool}:${active.id}`, {
      ...active,
      roster: workspace.sources[tool],
      data: workspace[payload[tool]],
    });
    delete index.sources[tool];
    if (activities && index.activities) {
      index.activities[tool] = {
        active: active.id,
        saved: activities.saved.map((item) => item.id),
      };
      for (const item of activities.saved) add(`${tool}:${item.id}`, item);
    }
  }
  add("index", index);
  return documents;
}

/** Reject missing, unreferenced or misidentified documents before exposing a workspace. */
export function assembleDocuments(rows: TeachingDocument[], revision: number): TeachingData {
  const documents = new Map(rows.map((row) => [row.key, row]));
  function take(key: string) {
    const row = documents.get(key);
    if (
      !row ||
      row.version !== 1 ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      row.revision > revision
    )
      throw new Error("Missing or invalid teaching document");
    documents.delete(key);
    return parseSavedJson(row.contents);
  }
  function item(scope: string, id: string) {
    const value = take(`${scope}:${id}`);
    if (!record(value) || value.id !== id) throw new Error("Invalid document identity");
    return value;
  }
  const index = v.parse(indexSchema, take("index"));
  const activities: Record<string, unknown> | undefined = index.activities && {};
  const workspace: Record<string, unknown> = {
    classes: index.classes.map((id) => item("class", id)),
    sources: index.sources,
    timer: take("timer"),
  };
  if (activities) workspace.activities = activities;
  if (index.teamDestination !== undefined) workspace.teamDestination = index.teamDestination;
  if (index.lockerSessions)
    workspace.lockerSessions = Object.fromEntries(
      index.lockerSessions.map((id) => [id, take(`locker:${id}`)]),
    );
  for (const tool of tools) {
    const entries = index.activities?.[tool];
    const { id, name, roster, data } = item(tool, entries?.active ?? "initial");
    workspace[payload[tool]] = data;
    if (roster !== undefined) index.sources[tool] = roster;
    if (entries && activities)
      activities[tool] = {
        active: { id, name },
        saved: entries.saved.map((key) => item(tool, key)),
      };
  }
  const machines = index.machines.map((id) => item("cabinet", id));
  if (documents.size) throw new Error("Unreferenced teaching documents");
  return {
    workspace: decodeWorkspace(workspace),
    ocenomat: validateCabinetDocuments({ activeId: index.activeId, machines }),
  };
}

/** Changing an activity's selection can reorder object keys, but only array order matters. */
function stableJson(data: unknown) {
  return JSON.stringify(data, (_, value) =>
    record(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

/** Compare JSON values without treating reordered object fields as edits. */
export function sameJson(left: unknown, right: unknown) {
  return stableJson(left) === stableJson(right);
}

/** Match only the example created by this storage path, ignoring unique generated IDs.
 * Legacy users could copy the class into both lessons themselves.
 */
export function isUntouchedDemo(data: TeachingData, origin: "legacy" | "fresh") {
  const reference = { workspace: initialWorkspace(true), ocenomat: initialCabinets() };
  const students = data.workspace.classes[0]?.students;
  const cabinet = data.ocenomat.machines[0];
  const expected = reference.ocenomat.machines[0];
  const roster = reference.workspace.classes[0].students;
  if (
    !students ||
    students.length !== roster.length ||
    !cabinet ||
    cabinet.tasks.length !== expected.tasks.length
  )
    return false;
  const studentIds = students.map(({ id }) => id);
  const cabinetIds = [cabinet.id, ...cabinet.tasks.map(({ id }) => id)];
  // HTTP uses Math.random().toString(36).slice(2) for the entire roster, never a mix.
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
  const fallback = /^[a-z0-9]{9,14}$/;
  if (
    new Set(studentIds).size !== studentIds.length ||
    new Set(cabinetIds).size !== cabinetIds.length ||
    !(studentIds.every((id) => uuid.test(id)) || studentIds.every((id) => fallback.test(id))) ||
    !cabinetIds.every((id) => /^[\da-f]{32}$/.test(id))
  )
    return false;
  roster.forEach((student, i) => (student.id = studentIds[i]));
  if (origin === "fresh") seedDemoRosters(reference.workspace);
  reference.ocenomat.activeId = expected.id = cabinet.id;
  expected.tasks.forEach((task, i) => (task.id = cabinet.tasks[i].id));
  return sameJson(reference, data);
}
