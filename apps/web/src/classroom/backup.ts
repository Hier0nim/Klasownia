import { ValidationError } from "../storage/errors.ts";
import { validateTournamentLayout } from "./rules/tournaments.ts";
import { groupCoreRefs } from "./rules/groups.ts";
import { TOOL_OWNERS, type RecordRef } from "../storage/types.ts";
import {
  divisionRef,
  drawRef,
  expectClosedKeys,
  expectObject,
  initialDivisionValue,
  lifecycleRef,
  membershipRef,
  nameRef,
  orderRef,
  occupancyRef,
  playRef,
  scheduleRef,
  scoreRef,
  parsePlayValue,
  parseRecordValueForTarget,
  parseScheduleValue,
  parseOccupancyValue,
  parseScoreValue,
  parseArrangementValue,
  parseDivisionValue,
  parseDrawValue,
  parseLifecycleValue,
  parseMembershipValue,
  parseNameValue,
  parseOrderValue,
  parseProfileValue,
  parseQuickValue,
  parseScopeValue,
  parseSessionValue,
  parseTimerValue,
  profileRef,
  quickRef,
  refKey,
  scopeRef,
  sessionRef,
  timerRef,
  validateRecordRef,
} from "./records.ts";

export interface PortableRow {
  readonly target: RecordRef;
  readonly value: unknown;
}

function requireValid(condition: boolean): asserts condition {
  if (!condition) throw new ValidationError("Invalid or incomplete classroom backup.");
}

/** Validate saved state as a whole. A past winner may now be absent or removed. */
export function reviewBackup(input: unknown) {
  const file = expectObject(input, "backup");
  expectClosedKeys(file, ["format", "version", "records"], "backup");
  requireValid(
    file.format === "klasownia" &&
      (file.version === 1 || file.version === 2) &&
      Array.isArray(file.records),
  );
  const result = reviewRows(file.records, file.version);
  requireValid(result.timer !== undefined);
  return { ...result, timer: result.timer };
}

/** Check complete changed groups, their occupied quick slots and imported tournaments. */
export function reviewRelatedRecords(rows: readonly PortableRow[]) {
  reviewRows(rows, 2, true);
}

function reviewRows(rows: readonly unknown[], version: 1 | 2, partial = false) {
  const remaining = new Map<string, unknown>();
  const groups: string[] = [];
  const classIds: string[] = [];
  const tournaments: string[] = [];
  const arrangements: RecordRef[] = [];
  const games: RecordRef[] = [];
  const cabinets: RecordRef[] = [];
  for (const item of rows) {
    const row = expectObject(item, "record");
    expectClosedKeys(row, ["target", "value"], "record");
    const target = validateRecordRef(row.target, "target");
    const key = refKey(target);
    requireValid(!remaining.has(key));
    remaining.set(key, row.value);
    if (target.kind === "scope") groups.push(target.groupId);
    if (target.kind === "play") {
      requireValid(version === 2);
      tournaments.push(target.tournamentId);
    }
    if (target.kind === "arrangement") {
      requireValid(version === 2);
      arrangements.push(target);
    }
    if (target.kind === "game") {
      requireValid(version === 2);
      games.push(target);
    }
    if (target.kind === "cabinet") {
      requireValid(version === 2);
      cabinets.push(target);
    }
  }

  const records: PortableRow[] = [];
  function take<T>(target: RecordRef, parse: (raw: unknown, label: string) => T): T {
    const key = refKey(target);
    const value = parse(remaining.get(key), target.kind);
    remaining.delete(key);
    records.push({ target, value });
    return value;
  }

  const timer = partial ? undefined : take(timerRef(), parseTimerValue);
  const slots = new Map<string, string>();
  const removed: RecordRef[] = [];
  const removedKeys = new Set<string>();
  const markRemoved = (target: RecordRef): void => {
    const key = refKey(target);
    if (!removedKeys.has(key)) {
      removedKeys.add(key);
      removed.push(target);
    }
  };
  let people = 0;
  const liveByGroup = new Map<string, Set<string>>();
  for (const id of groups) {
    const { scope, tool } = take(scopeRef(id), parseScopeValue);
    if (scope === "class") classIds.push(id);
    const { state } = take(lifecycleRef(id), parseLifecycleValue);
    const { name } = take(nameRef(id), parseNameValue);
    requireValid((scope === "class") === (tool === null));
    requireValid((scope === "quick") === (name === null));
    if (scope === "quick") {
      requireValid(tool !== null && state === "active" && !slots.has(tool));
      slots.set(tool, id);
    }

    const members = new Set(take(membershipRef(id), parseMembershipValue).participantIds);
    const order = take(orderRef(id), parseOrderValue).participantIds;
    const { absentIds, guestIds } = take(sessionRef(id), parseSessionValue);
    requireValid(order.length === members.size && order.every((p) => members.has(p)));
    requireValid(absentIds.every((p) => members.has(p)) && guestIds.every((p) => !members.has(p)));
    const live = new Set([...order, ...guestIds]);
    liveByGroup.set(id, live);
    const labels = new Set<number>();
    for (const person of live) {
      const profile = take(profileRef(id, person), parseProfileValue);
      requireValid(profile.guest === !members.has(person) && !labels.has(profile.label));
      labels.add(profile.label);
    }
    people += live.size;

    const draw = take(drawRef(id), parseDrawValue);
    if (draw.status !== "empty") {
      requireValid(scope === "class" || tool === "losik");
      const references = new Set(draw.queue);
      if (draw.winnerId) references.add(draw.winnerId);
      for (const capture of draw.captured ?? []) {
        requireValid(!live.has(capture.participantId) && references.has(capture.participantId));
        references.delete(capture.participantId);
      }
      requireValid([...references].every((p) => live.has(p)));
      const past = new Set(draw.drawnIds);
      for (const capture of draw.captured ?? []) past.add(capture.participantId);
      for (const person of past) {
        if (!live.has(person)) markRemoved(profileRef(id, person));
      }
    }

    const divisionKey = refKey(divisionRef(id));
    if (version === 1 && !remaining.has(divisionKey)) {
      remaining.set(divisionKey, initialDivisionValue());
    }
    const division = take(divisionRef(id), parseDivisionValue);
    if (division.status === "realized") {
      requireValid(scope === "class" || tool === "sklady");
      const assigned = new Set<string>();
      for (const team of division.teams) {
        for (const participantId of team.participantIds) assigned.add(participantId);
      }
      const capturedIds = new Set((division.captured ?? []).map((entry) => entry.participantId));
      for (const participantId of assigned) {
        requireValid(live.has(participantId) || capturedIds.has(participantId));
        if (!live.has(participantId)) markRemoved(profileRef(id, participantId));
      }
      for (const capture of division.captured ?? []) {
        requireValid(assigned.has(capture.participantId) && !live.has(capture.participantId));
      }
    }
  }
  for (const tool of TOOL_OWNERS) {
    if (partial && !slots.has(tool) && !remaining.has(refKey(quickRef(tool)))) continue;
    const slot = take(quickRef(tool), parseQuickValue);
    requireValid(slot.groupId === (slots.get(tool) ?? null));
  }
  // Frozen teams can outlive their source. Reusing an ID would link them to unrelated people.
  for (const target of arrangements) {
    const { sourceGroupId, division } = take(target, parseArrangementValue);
    const live = liveByGroup.get(sourceGroupId);
    if (!live) {
      markRemoved(scopeRef(sourceGroupId));
      for (const ref of groupCoreRefs(sourceGroupId)) markRemoved(ref);
    }
    for (const team of division.teams) {
      for (const participantId of team.participantIds) {
        if (!live?.has(participantId)) markRemoved(profileRef(sourceGroupId, participantId));
      }
    }
  }
  for (const id of tournaments) {
    const play = take(playRef(id), parsePlayValue);
    // Completion requires a frozen result, which this schema cannot represent.
    requireValid(play.state !== "completed");
    const { matchIds } = take(scheduleRef(id), parseScheduleValue);
    const { slotIndices } = take(occupancyRef(id), parseOccupancyValue);
    const matches = validateTournamentLayout(id, matchIds, slotIndices);
    for (const match of matches) take(scoreRef(id, match), parseScoreValue);
  }
  for (const target of games) {
    take(target, (raw, label) => parseRecordValueForTarget(target, raw, label));
  }
  for (const target of cabinets) {
    take(target, (raw, label) => parseRecordValueForTarget(target, raw, label));
  }
  // Leftovers indicate orphaned records or a tool this reader cannot restore.
  requireValid(remaining.size === 0);
  return {
    records,
    removed,
    groups: groups.length,
    classIds,
    arrangements: arrangements.length,
    cabinets: cabinets.length,
    people,
    timer: timer?.status,
  };
}
