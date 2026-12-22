import * as v from "valibot";
import { ValidationError } from "../storage/errors.ts";
import { REMOVABLE_RECORD_KINDS, TOOL_OWNERS } from "../storage/types.ts";
import type {
  ArrangementRecord,
  CabinetRecord,
  CapturedProfile,
  DivisionMode,
  DivisionRecord,
  DivisionTeam,
  DrawRecord,
  ExpectedVersion,
  GameRecord,
  GroupScope,
  JsonValue,
  LifecycleRecord,
  LifecycleState,
  MembershipRecord,
  NameRecord,
  OccupancyRecord,
  OrderRecord,
  PlayRecord,
  PlayState,
  ProfileRecord,
  QuickRecord,
  RecordChange,
  RecordKind,
  RecordRef,
  RefOf,
  ScheduleRecord,
  ScopeRecord,
  ScopedRef,
  ScoreRecord,
  SessionRecord,
  StoredRecordFor,
  TimerPhase,
  TimerRecord,
  TimerSettings,
  ToolOwner,
} from "../storage/types.ts";
import { activityHeader, lockerSession, roster, tournament } from "../app/workspace-schema.ts";
import { validateState } from "../features/ocenomat/model.ts";
import { hasPlayableFixtures } from "../features/gramy/session.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_NAME_LENGTH = 120;
const MAX_LIST_LENGTH = 1000;
const MAX_COUNT = 1_000_000;
const MAX_SCORE = 1_000_000;
const MAX_JSON_DEPTH = 32;
const MAX_RECORD_ID_LENGTH = 128;
const MAX_TIMER_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_TIMER_COUNT = 1000;

export const DEFAULT_TIMER_SETTINGS: TimerSettings = Object.freeze({
  mode: "single",
  workMs: 5 * 60_000,
  restMs: 60_000,
  count: 3,
  sound: true,
});

export function initialTimerValue(): TimerRecord {
  return { status: "stopped", settings: { ...DEFAULT_TIMER_SETTINGS } };
}

export function initialQuickValue(): QuickRecord {
  return { groupId: null };
}

export function initialDivisionValue(): DivisionRecord {
  return { status: "empty" };
}

export type RefFieldName =
  | "arrangementId"
  | "gameId"
  | "cabinetId"
  | "groupId"
  | "participantId"
  | "tournamentId"
  | "matchId"
  | "tool";

const refFieldsByKind: { readonly [K in RecordKind]: readonly RefFieldName[] } = {
  scope: ["groupId"],
  lifecycle: ["groupId"],
  name: ["groupId"],
  membership: ["groupId"],
  order: ["groupId"],
  session: ["groupId"],
  profile: ["groupId", "participantId"],
  quick: ["tool"],
  draw: ["groupId"],
  division: ["groupId"],
  arrangement: ["arrangementId"],
  game: ["gameId"],
  cabinet: ["cabinetId"],
  play: ["tournamentId"],
  schedule: ["tournamentId"],
  occupancy: ["tournamentId"],
  score: ["tournamentId", "matchId"],
  timer: [],
};

const removableKinds: ReadonlySet<RecordKind> = new Set<RecordKind>(REMOVABLE_RECORD_KINDS);

function invalid(message: string): never {
  throw new ValidationError(message);
}

export function expectObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

export function expectClosedKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      invalid(`${label} has unknown field "${key}".`);
    }
  }
}

function readClosed(
  value: unknown,
  label: string,
  allowed: readonly string[],
): Record<string, unknown> {
  const object = expectObject(value, label);
  expectClosedKeys(object, allowed, label);
  return object;
}

export function isDenseList(value: readonly unknown[]): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) {
      return false;
    }
  }
  return true;
}

export function assertDenseList(value: readonly unknown[], label: string): void {
  if (!isDenseList(value)) {
    invalid(`${label} must not contain empty slots.`);
  }
}

export function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function validateUuidField(value: unknown, label: string): string {
  if (!isCanonicalUuid(value)) {
    invalid(`${label} must be a canonical lowercase UUID.`);
  }
  return value;
}

/** Validate a non-empty UI string ID. Keys escape the ID with JSON, so punctuation is safe. */
export function validateUiIdField(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_RECORD_ID_LENGTH) {
    invalid(`${label} must be a non-empty string of at most ${MAX_RECORD_ID_LENGTH} characters.`);
  }
  return value;
}

export function validateExpectedVersion(value: unknown, label: string): ExpectedVersion {
  if (value === "absent") {
    return "absent";
  }
  return validateUuidField(value, label);
}

function validateNonNegativeInteger(value: unknown, label: string, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    invalid(`${label} must be an integer between 0 and ${max}.`);
  }
  return value;
}

export function parseName(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_NAME_LENGTH) {
    invalid(`${label} length is out of bounds.`);
  }
  if (value.trim().length === 0 || value.trim() !== value) {
    invalid(`${label} cannot be blank or have surrounding whitespace.`);
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      invalid(`${label} contains control characters.`);
    }
  }
  return value;
}

function parseTeamName(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length > MAX_NAME_LENGTH) {
    invalid(`${label} length is out of bounds.`);
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      invalid(`${label} contains control characters.`);
    }
  }
  return value;
}

function parseDivisionSetting(value: unknown, label: string): number {
  const setting = validateNonNegativeInteger(value, label, MAX_LIST_LENGTH);
  if (setting === 0) {
    invalid(`${label} must be positive.`);
  }
  return setting;
}

export function parseToolOwner(value: unknown, label: string): ToolOwner {
  if (typeof value !== "string" || !TOOL_OWNERS.includes(value as ToolOwner)) {
    invalid(`${label} must be one of ${TOOL_OWNERS.join(", ")}.`);
  }
  return value as ToolOwner;
}

function parseDenseArray<T>(
  value: unknown,
  label: string,
  noun: string,
  parse: (item: unknown, label: string) => T,
): readonly T[] {
  if (!Array.isArray(value) || value.length > MAX_LIST_LENGTH) {
    invalid(`${label} must be an array of at most ${MAX_LIST_LENGTH} ${noun}.`);
  }
  assertDenseList(value, label);
  return value.map((item, index) => parse(item, `${label}[${index}]`));
}

function parseUuidList(value: unknown, label: string): readonly string[] {
  return parseDenseArray(value, label, "UUIDs", validateUuidField);
}

function parseUniqueUuidList(value: unknown, label: string): readonly string[] {
  const ids = parseUuidList(value, label);
  if (new Set(ids).size !== ids.length) {
    invalid(`${label} must not list an ID more than once.`);
  }
  return ids;
}

function parseSlotIndexList(value: unknown, label: string): readonly number[] {
  return parseDenseArray(value, label, "slot indices", (item, itemLabel) =>
    validateNonNegativeInteger(item, itemLabel, MAX_COUNT),
  );
}

export function parseScopeValue(value: unknown, label: string): ScopeRecord {
  const object = readClosed(value, label, ["scope", "tool"]);
  const scope = object["scope"];
  if (scope !== "quick" && scope !== "named" && scope !== "class") {
    invalid(`${label}.scope must be "quick", "named" or "class".`);
  }
  const toolValue = object["tool"];
  if (toolValue === null) {
    return { scope: scope as GroupScope, tool: null };
  }
  return { scope: scope as GroupScope, tool: parseToolOwner(toolValue, `${label}.tool`) };
}

export function parseNameValue(value: unknown, label: string): NameRecord {
  const object = readClosed(value, label, ["name"]);
  const rawName = object["name"];
  return { name: rawName === null ? null : parseName(rawName, `${label}.name`) };
}

export function parseLifecycleValue(value: unknown, label: string): LifecycleRecord {
  const state = readClosed(value, label, ["state"])["state"];
  if (state !== "active" && state !== "archived") {
    invalid(`${label}.state must be "active" or "archived".`);
  }
  return { state: state as LifecycleState };
}

export function parseMembershipValue(value: unknown, label: string): MembershipRecord {
  const object = readClosed(value, label, ["participantIds"]);
  return {
    participantIds: parseUniqueUuidList(object["participantIds"], `${label}.participantIds`),
  };
}

export function parseOrderValue(value: unknown, label: string): OrderRecord {
  const object = readClosed(value, label, ["participantIds"]);
  return {
    participantIds: parseUniqueUuidList(object["participantIds"], `${label}.participantIds`),
  };
}

export function parseSessionValue(value: unknown, label: string): SessionRecord {
  const object = readClosed(value, label, ["absentIds", "guestIds"]);
  return {
    absentIds: parseUniqueUuidList(object["absentIds"], `${label}.absentIds`),
    guestIds: parseUniqueUuidList(object["guestIds"], `${label}.guestIds`),
  };
}

function parseProfileLabel(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    invalid(`${label} must be a positive integer.`);
  }
  return value;
}

export function parseProfileValue(value: unknown, label: string): ProfileRecord {
  const object = readClosed(value, label, ["displayName", "label", "guest"]);
  if (typeof object["guest"] !== "boolean") {
    invalid(`${label}.guest must be a boolean.`);
  }
  return {
    displayName: parseName(object["displayName"], `${label}.displayName`),
    label: parseProfileLabel(object["label"], `${label}.label`),
    guest: object["guest"],
  };
}

export function parseQuickValue(value: unknown, label: string): QuickRecord {
  const object = readClosed(value, label, ["groupId"]);
  const groupId = object["groupId"];
  return { groupId: groupId === null ? null : validateUuidField(groupId, `${label}.groupId`) };
}

function parseCapturedProfiles(
  value: unknown,
  label: string,
  includeGuest = false,
): readonly CapturedProfile[] {
  const entries = parseDenseArray(value, label, "captured profiles", (item, itemLabel) => {
    const fields = ["participantId", "displayName", "label"];
    if (includeGuest) fields.push("guest");
    const object = readClosed(item, itemLabel, fields);
    if ("guest" in object && typeof object.guest !== "boolean")
      invalid(`${itemLabel}.guest must be boolean.`);
    return {
      ...(typeof object.guest === "boolean" ? { guest: object.guest } : {}),
      participantId: validateUuidField(object["participantId"], `${itemLabel}.participantId`),
      displayName: parseName(object["displayName"], `${itemLabel}.displayName`),
      label: parseProfileLabel(object["label"], `${itemLabel}.label`),
    };
  });
  if (entries.length === 0) {
    invalid(`${label} must not be empty; omit captured when no profiles are captured.`);
  }
  if (new Set(entries.map((entry) => entry.participantId)).size !== entries.length) {
    invalid(`${label} must not capture a participant more than once.`);
  }
  return entries;
}

export function parseDrawValue(value: unknown, label: string): DrawRecord {
  const object = expectObject(value, label);
  const status = object["status"];
  if (status === "empty") {
    expectClosedKeys(object, ["status"], label);
    return { status: "empty" };
  }
  if (status !== "realized") {
    invalid(`${label}.status must be "empty" or "realized".`);
  }
  expectClosedKeys(
    object,
    ["status", "winnerId", "queue", "noRepeat", "mode", "served", "captured", "drawnIds"],
    label,
  );
  const modeValue = object["mode"];
  if (modeValue !== undefined && modeValue !== "single" && modeValue !== "queue") {
    invalid(`${label}.mode must be "single" or "queue".`);
  }
  const served =
    object["served"] === undefined
      ? undefined
      : parseUniqueUuidList(object["served"], `${label}.served`);
  const drawnIds =
    object["drawnIds"] === undefined
      ? undefined
      : parseUniqueUuidList(object["drawnIds"], `${label}.drawnIds`);
  if (drawnIds && drawnIds.length !== object["noRepeat"]) {
    invalid(`${label}.noRepeat must match the number of drawn participants.`);
  }
  const winnerValue = object["winnerId"];
  const winnerId =
    winnerValue === null ? null : validateUuidField(winnerValue, `${label}.winnerId`);
  const capturedValue = object["captured"];
  const captured =
    capturedValue === undefined
      ? undefined
      : parseCapturedProfiles(capturedValue, `${label}.captured`);
  return {
    status: "realized",
    winnerId,
    queue: parseUniqueUuidList(object["queue"], `${label}.queue`),
    noRepeat: validateNonNegativeInteger(object["noRepeat"], `${label}.noRepeat`, MAX_COUNT),
    ...(modeValue === undefined ? {} : { mode: modeValue as "single" | "queue" }),
    ...(served === undefined ? {} : { served }),
    ...(captured === undefined ? {} : { captured }),
    ...(drawnIds === undefined ? {} : { drawnIds }),
  };
}

export function parseDivisionValue(value: unknown, label: string): DivisionRecord {
  const object = expectObject(value, label);
  const status = object["status"];
  if (status === "empty") {
    expectClosedKeys(object, ["status", "mode", "count", "size"], label);
    const emptyMode = object["mode"];
    if (emptyMode !== undefined && emptyMode !== "count" && emptyMode !== "size") {
      invalid(`${label}.mode must be "count" or "size".`);
    }
    const count =
      object["count"] === undefined
        ? undefined
        : parseDivisionSetting(object["count"], `${label}.count`);
    const size =
      object["size"] === undefined
        ? undefined
        : parseDivisionSetting(object["size"], `${label}.size`);
    return {
      status: "empty",
      ...(emptyMode === undefined ? {} : { mode: emptyMode as DivisionMode }),
      ...(count === undefined ? {} : { count }),
      ...(size === undefined ? {} : { size }),
    };
  }
  if (status !== "realized") {
    invalid(`${label}.status must be "empty" or "realized".`);
  }
  expectClosedKeys(
    object,
    ["status", "mode", "value", "count", "size", "teams", "pins", "captured"],
    label,
  );
  const mode = object["mode"];
  if (mode !== "count" && mode !== "size") {
    invalid(`${label}.mode must be "count" or "size".`);
  }
  const setting = parseDivisionSetting(object["value"], `${label}.value`);
  const count =
    object["count"] === undefined
      ? undefined
      : parseDivisionSetting(object["count"], `${label}.count`);
  const size =
    object["size"] === undefined
      ? undefined
      : parseDivisionSetting(object["size"], `${label}.size`);
  const teams = parseDenseArray(object["teams"], `${label}.teams`, "teams", (item, itemLabel) => {
    const team = readClosed(item, itemLabel, ["teamId", "participantIds", "name", "color"]);
    const name =
      team["name"] === undefined ? undefined : parseTeamName(team["name"], `${itemLabel}.name`);
    const color =
      team["color"] === undefined
        ? undefined
        : validateNonNegativeInteger(team["color"], `${itemLabel}.color`, MAX_COUNT);
    return {
      teamId: validateUuidField(team["teamId"], `${itemLabel}.teamId`),
      participantIds: parseUniqueUuidList(team["participantIds"], `${itemLabel}.participantIds`),
      ...(name === undefined ? {} : { name }),
      ...(color === undefined ? {} : { color }),
    };
  });
  if (teams.length === 0) {
    invalid(`${label}.teams must contain at least one team.`);
  }
  if (new Set(teams.map((team) => team.teamId)).size !== teams.length) {
    invalid(`${label}.teams must not repeat a team ID.`);
  }
  if (mode === "count" && teams.length !== setting) {
    invalid(`${label}.teams must contain exactly ${setting} teams.`);
  }
  const assigned = new Set<string>();
  for (const team of teams) {
    if (mode === "size" && team.participantIds.length > setting) {
      invalid(`${label}.teams must not exceed size ${setting}.`);
    }
    for (const participantId of team.participantIds) {
      if (assigned.has(participantId)) {
        invalid(`${label}.teams must assign a participant at most once.`);
      }
      assigned.add(participantId);
    }
  }
  if (assigned.size > MAX_LIST_LENGTH) {
    invalid(`${label}.teams lists too many participants.`);
  }
  const pins = parseUniqueUuidList(object["pins"], `${label}.pins`);
  for (const participantId of pins) {
    if (!assigned.has(participantId)) {
      invalid(`${label}.pins must reference assigned participants.`);
    }
  }
  const capturedValue = object["captured"];
  const captured =
    capturedValue === undefined
      ? undefined
      : parseCapturedProfiles(capturedValue, `${label}.captured`, true);
  if (captured) {
    for (const entry of captured) {
      if (!assigned.has(entry.participantId)) {
        invalid(`${label}.captured must reference participants in teams.`);
      }
      if (pins.includes(entry.participantId)) {
        invalid(`${label}.pins cannot include removed participants.`);
      }
    }
  }
  return {
    status: "realized",
    mode: mode as DivisionMode,
    value: setting,
    ...(count === undefined ? {} : { count }),
    ...(size === undefined ? {} : { size }),
    teams: teams as readonly DivisionTeam[],
    pins,
    ...(captured === undefined ? {} : { captured }),
  };
}

export function parseArrangementValue(value: unknown, label: string): ArrangementRecord {
  const row = readClosed(value, label, ["name", "sourceGroupId", "division", "people"]);
  const division = parseDivisionValue(row.division, `${label}.division`);
  if (division.status !== "realized") invalid(`${label} requires a realized division.`);
  const missing = new Set(division.teams.flatMap((team) => team.participantIds));
  for (const person of division.captured ?? []) missing.delete(person.participantId);
  const labels = new Set<number>();
  const people = parseDenseArray(row.people, `${label}.people`, "people", (item, path) => {
    const { participantId, ...profile } = expectObject(item, path);
    const id = validateUuidField(participantId, `${path}.participantId`);
    const parsed = parseProfileValue(profile, path);
    if (!missing.delete(id) || labels.has(parsed.label))
      invalid(`${path} is unexpected or repeated.`);
    labels.add(parsed.label);
    return { participantId: id, ...parsed };
  });
  if (missing.size) invalid(`${label} lacks profiles for assigned participants.`);
  return {
    name: parseName(row.name, `${label}.name`),
    sourceGroupId: validateUuidField(row.sourceGroupId, `${label}.sourceGroupId`),
    division,
    people,
  };
}

const gameRecordSchema = v.strictObject({
  header: activityHeader,
  data: tournament,
  roster: v.optional(roster),
  archived: v.optional(v.boolean()),
});

/** Detached copies and historical roster labels do not occupy a group's draft slot. */
export function draftGroup(game: GameRecord) {
  const group = game.roster?.classId;
  if (!game.archived && game.data.stage === "setup" && isCanonicalUuid(group)) return group;
}

export function parseGameValue(value: unknown, label: string, gameId?: string): GameRecord {
  const parsed = v.safeParse(gameRecordSchema, value);
  if (!parsed.success) {
    invalid(
      `${label} is not a valid game record: ${parsed.issues[0]?.message ?? "invalid shape"}.`,
    );
  }
  const game = parsed.output;
  if (game.data.matches.some((match) => match.teams && !match.done))
    invalid(`${label} has a frozen lineup before completion.`);
  if (!hasPlayableFixtures(game.data)) invalid(`${label} has conflicting court assignments.`);
  if (gameId !== undefined && game.header.id !== gameId) {
    invalid(`${label}.header.id must match gameId.`);
  }
  return game;
}

export function parseCabinetValue(
  value: unknown,
  label: string,
  cabinetId?: string,
): CabinetRecord {
  const object = readClosed(value, label, ["machine", "session"]);
  const machineObject = readClosed(object["machine"], `${label}.machine`, [
    "id",
    "name",
    "color",
    "demo",
    "tasks",
    "round",
  ]);
  const rawDemo = machineObject["demo"];
  if (rawDemo !== undefined && typeof rawDemo !== "boolean") {
    invalid(`${label}.machine.demo must be a boolean.`);
  }
  let machineState: ReturnType<typeof validateState>;
  try {
    machineState = validateState({
      activeId: typeof machineObject["id"] === "string" ? machineObject["id"] : null,
      machines: [machineObject],
    });
  } catch {
    invalid(`${label}.machine is not a valid Paczkomat set.`);
  }
  const machine = machineState.machines[0];
  if (!machine) invalid(`${label}.machine is missing.`);
  if (rawDemo === undefined) delete machine.demo;
  if (cabinetId !== undefined && machine.id !== cabinetId) {
    invalid(`${label}.machine.id must match cabinetId.`);
  }
  const sessionValue = object["session"];
  let session: CabinetRecord["session"];
  if (sessionValue !== undefined) {
    const parsedSession = v.safeParse(lockerSession, sessionValue);
    if (!parsedSession.success) {
      invalid(
        `${label}.session is not a valid locker session: ${parsedSession.issues[0]?.message ?? "invalid shape"}.`,
      );
    }
    session = parsedSession.output;
    if (session.roundId !== machine.round?.boxes[0]?.id)
      invalid(`${label}.session must belong to the current locker round.`);
  }
  return { machine, ...(session === undefined ? {} : { session }) };
}

export function parsePlayValue(value: unknown, label: string): PlayRecord {
  const state = readClosed(value, label, ["state"])["state"];
  if (state !== "open" && state !== "started" && state !== "completed") {
    invalid(`${label}.state must be "open", "started" or "completed".`);
  }
  return { state: state as PlayState };
}

export function parseScheduleValue(value: unknown, label: string): ScheduleRecord {
  const object = readClosed(value, label, ["matchIds"]);
  return { matchIds: parseUuidList(object["matchIds"], `${label}.matchIds`) };
}

export function parseOccupancyValue(value: unknown, label: string): OccupancyRecord {
  const object = readClosed(value, label, ["slotIndices"]);
  return {
    slotIndices: parseSlotIndexList(object["slotIndices"], `${label}.slotIndices`),
  };
}

export function parseScoreValue(value: unknown, label: string): ScoreRecord {
  const object = readClosed(value, label, ["home", "away"]);
  return {
    home: validateNonNegativeInteger(object["home"], `${label}.home`, MAX_SCORE),
    away: validateNonNegativeInteger(object["away"], `${label}.away`, MAX_SCORE),
  };
}

export function parseTimerSettingsValue(value: unknown, label: string): TimerSettings {
  const object = readClosed(value, label, ["mode", "workMs", "restMs", "count", "sound"]);
  const mode = object["mode"];
  if (mode !== "single" && mode !== "interval") {
    invalid(`${label}.mode must be "single" or "interval".`);
  }
  const workMs = validateNonNegativeInteger(
    object["workMs"],
    `${label}.workMs`,
    MAX_TIMER_DURATION_MS,
  );
  if (workMs === 0) {
    invalid(`${label}.workMs must be positive.`);
  }
  const restMs = validateNonNegativeInteger(
    object["restMs"],
    `${label}.restMs`,
    MAX_TIMER_DURATION_MS,
  );
  const count = validateNonNegativeInteger(object["count"], `${label}.count`, MAX_TIMER_COUNT);
  if (count === 0) {
    invalid(`${label}.count must be positive.`);
  }
  if (typeof object["sound"] !== "boolean") {
    invalid(`${label}.sound must be a boolean.`);
  }
  return { mode, workMs, restMs, count, sound: object["sound"] };
}

function validateTimerPhase(
  settings: TimerSettings,
  phase: unknown,
  round: number,
  label: string,
): TimerPhase {
  if (phase !== "work" && phase !== "rest") {
    invalid(`${label} must be "work" or "rest".`);
  }
  if (phase === "rest") {
    if (settings.mode !== "interval" || settings.restMs === 0 || round >= settings.count) {
      invalid(`${label} rest is allowed only between interval work phases.`);
    }
  }
  return phase;
}

export function parseTimerValue(value: unknown, label: string): TimerRecord {
  const object = expectObject(value, label);
  const status = object["status"];
  if (status === "stopped" || status === "finished") {
    expectClosedKeys(object, ["status", "settings"], label);
    return {
      status,
      settings: parseTimerSettingsValue(object["settings"], `${label}.settings`),
    };
  }
  if (status !== "running" && status !== "paused") {
    invalid(`${label}.status must be "stopped", "running", "paused" or "finished".`);
  }
  const valueField = status === "running" ? "deadlineMs" : "remainingMs";
  expectClosedKeys(object, ["status", "settings", "phase", "round", valueField], label);
  const settings = parseTimerSettingsValue(object["settings"], `${label}.settings`);
  const round = validateNonNegativeInteger(object["round"], `${label}.round`, MAX_TIMER_COUNT);
  if (round === 0 || round > settings.count || (settings.mode === "single" && round !== 1)) {
    invalid(`${label}.round must be between 1 and ${settings.count}.`);
  }
  const phase = validateTimerPhase(settings, object["phase"], round, `${label}.phase`);
  if (status === "running") {
    return {
      status,
      settings,
      phase,
      round,
      deadlineMs: validateNonNegativeInteger(
        object["deadlineMs"],
        `${label}.deadlineMs`,
        Number.MAX_SAFE_INTEGER,
      ),
    };
  }
  const remainingMs = validateNonNegativeInteger(
    object["remainingMs"],
    `${label}.remainingMs`,
    Number.MAX_SAFE_INTEGER,
  );
  if (remainingMs === 0) {
    invalid(`${label}.remainingMs must be positive.`);
  }
  return { status, settings, phase, round, remainingMs };
}

const recordParsers = {
  scope: parseScopeValue,
  lifecycle: parseLifecycleValue,
  name: parseNameValue,
  membership: parseMembershipValue,
  order: parseOrderValue,
  session: parseSessionValue,
  profile: parseProfileValue,
  quick: parseQuickValue,
  draw: parseDrawValue,
  division: parseDivisionValue,
  arrangement: parseArrangementValue,
  game: parseGameValue,
  cabinet: parseCabinetValue,
  play: parsePlayValue,
  schedule: parseScheduleValue,
  occupancy: parseOccupancyValue,
  score: parseScoreValue,
  timer: parseTimerValue,
} as const;

export function parseRecordValue(kind: RecordKind, value: unknown, label: string): unknown {
  return recordParsers[kind](value, label);
}

/** Parse a value and enforce IDs that must match the record target. */
export function parseRecordValueForTarget(
  target: RecordRef,
  value: unknown,
  label: string,
): unknown {
  if (target.kind === "game") return parseGameValue(value, label, target.gameId);
  if (target.kind === "cabinet") return parseCabinetValue(value, label, target.cabinetId);
  return parseRecordValue(target.kind, value, label);
}

export function cloneJsonValue(
  value: unknown,
  label: string,
  depth = 0,
  seen = new WeakSet<object>(),
): JsonValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      invalid(`${label} must contain only finite numbers.`);
    }
    return value;
  }
  if (depth >= MAX_JSON_DEPTH) {
    invalid(`${label} is nested too deeply.`);
  }
  if (Array.isArray(value)) {
    assertDenseList(value, label);
    if (seen.has(value)) {
      invalid(`${label} contains a cycle.`);
    }
    seen.add(value);
    const result = value.map((item, index) =>
      cloneJsonValue(item, `${label}[${index}]`, depth + 1, seen),
    );
    seen.delete(value);
    return result;
  }
  if (typeof value === "object" && value !== null) {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      invalid(`${label} must contain only plain objects.`);
    }
    if (seen.has(value)) {
      invalid(`${label} contains a cycle.`);
    }
    seen.add(value);
    const result: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
      const cloned = cloneJsonValue(item, `${label}.${key}`, depth + 1, seen);
      Object.defineProperty(result, key, {
        value: cloned,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    seen.delete(value);
    return result;
  }
  invalid(`${label} is not a JSON value.`);
}

export const scopeRef = (groupId: string): RefOf<"scope"> => ({ kind: "scope", groupId });
export const lifecycleRef = (groupId: string): RefOf<"lifecycle"> => ({
  kind: "lifecycle",
  groupId,
});
export const nameRef = (groupId: string): RefOf<"name"> => ({ kind: "name", groupId });
export const membershipRef = (groupId: string): RefOf<"membership"> => ({
  kind: "membership",
  groupId,
});
export const orderRef = (groupId: string): RefOf<"order"> => ({ kind: "order", groupId });
export const sessionRef = (groupId: string): RefOf<"session"> => ({
  kind: "session",
  groupId,
});
export const profileRef = (groupId: string, participantId: string): RefOf<"profile"> => ({
  kind: "profile",
  groupId,
  participantId,
});
export const quickRef = (tool: ToolOwner): RefOf<"quick"> => ({ kind: "quick", tool });
export const drawRef = (groupId: string): RefOf<"draw"> => ({ kind: "draw", groupId });
export const divisionRef = (groupId: string): RefOf<"division"> => ({
  kind: "division",
  groupId,
});
export const gameRef = (gameId: string): RefOf<"game"> => ({ kind: "game", gameId });
export const cabinetRef = (cabinetId: string): RefOf<"cabinet"> => ({
  kind: "cabinet",
  cabinetId,
});
export const playRef = (tournamentId: string): RefOf<"play"> => ({
  kind: "play",
  tournamentId,
});
export const scheduleRef = (tournamentId: string): RefOf<"schedule"> => ({
  kind: "schedule",
  tournamentId,
});
export const occupancyRef = (tournamentId: string): RefOf<"occupancy"> => ({
  kind: "occupancy",
  tournamentId,
});
export const scoreRef = (tournamentId: string, matchId: string): RefOf<"score"> => ({
  kind: "score",
  tournamentId,
  matchId,
});
export const timerRef = (): RefOf<"timer"> => ({ kind: "timer" });

export function refFieldsOf(kind: RecordKind): readonly RefFieldName[] {
  return refFieldsByKind[kind];
}

function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(refFieldsByKind, value);
}

export function refFieldValue(target: object, field: RefFieldName): string {
  const value = (target as Record<string, unknown>)[field];
  if (typeof value !== "string") {
    invalid(`Record target is missing ${field}.`);
  }
  return value;
}

function checkedRef(value: unknown, label: string, ownerOnly: boolean): Record<string, unknown> {
  const object = expectObject(value, label);
  const kind = object["kind"];
  if (!isRecordKind(kind)) {
    invalid(`${label}.kind is not a supported record kind.`);
  }
  const fields = refFieldsByKind[kind];
  const usedFields = ownerOnly
    ? kind === "quick" ||
      kind === "arrangement" ||
      kind === "game" ||
      kind === "cabinet" ||
      fields.length === 0
      ? []
      : [fields[0]!]
    : fields;
  expectClosedKeys(object, ["kind", ...usedFields], label);
  const result: Record<string, unknown> = { kind };
  for (const field of usedFields) {
    const raw = object[field];
    result[field] =
      field === "tool"
        ? parseToolOwner(raw, `${label}.${field}`)
        : field === "gameId" || field === "cabinetId"
          ? validateUiIdField(raw, `${label}.${field}`)
          : validateUuidField(raw, `${label}.${field}`);
  }
  return result;
}

export function validateRecordRef(value: unknown, label: string): RecordRef {
  return checkedRef(value, label, false) as unknown as RecordRef;
}

export function validateScopedRef(value: unknown, label: string): ScopedRef {
  return checkedRef(value, label, true) as unknown as ScopedRef;
}

export function refKey(ref: RecordRef): string {
  const values = refFieldsByKind[ref.kind].map((field) => refFieldValue(ref, field));
  return `${ref.kind}:${JSON.stringify(values)}`;
}

export function isRemovableRef(ref: RecordRef): boolean {
  return removableKinds.has(ref.kind);
}

export function buildPutChange(
  target: RecordRef,
  expected: ExpectedVersion,
  value: unknown,
  label: string,
): RecordChange {
  const validated = parseRecordValueForTarget(target, value, label);
  return { op: "put", target, expected, value: validated } as unknown as RecordChange;
}

export function putValueFor<K extends RecordKind>(
  change: Extract<RecordChange, { readonly op: "put" }>,
): StoredRecordFor<K>["value"] {
  return change.value as StoredRecordFor<K>["value"];
}

export function buildRemoveChange(target: RecordRef, expected: string): RecordChange {
  return { op: "remove", target, expected } as unknown as RecordChange;
}

export function absentPut(
  change: RecordChange | undefined,
): change is Extract<RecordChange, { readonly op: "put" }> {
  return change !== undefined && change.op === "put" && change.expected === "absent";
}

export function requiredReadRefs(ref: RecordRef): readonly RecordRef[] {
  switch (ref.kind) {
    case "scope":
      return [lifecycleRef(ref.groupId)];
    case "lifecycle":
      return [scopeRef(ref.groupId)];
    case "name":
      return [scopeRef(ref.groupId), lifecycleRef(ref.groupId)];
    case "order":
      return [scopeRef(ref.groupId), lifecycleRef(ref.groupId), membershipRef(ref.groupId)];
    case "membership":
      return [scopeRef(ref.groupId), lifecycleRef(ref.groupId)];
    case "session":
    case "profile":
      return [scopeRef(ref.groupId), lifecycleRef(ref.groupId), membershipRef(ref.groupId)];
    case "quick":
    case "arrangement":
    case "game":
    case "cabinet":
    case "timer":
      return [];
    case "draw":
    case "division":
      return [
        scopeRef(ref.groupId),
        lifecycleRef(ref.groupId),
        membershipRef(ref.groupId),
        orderRef(ref.groupId),
        sessionRef(ref.groupId),
      ];
    case "play":
      return [];
    case "schedule":
    case "occupancy":
      return [playRef(ref.tournamentId)];
    case "score":
      return [
        playRef(ref.tournamentId),
        scheduleRef(ref.tournamentId),
        occupancyRef(ref.tournamentId),
      ];
  }
}
