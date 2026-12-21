import { ValidationError } from "../../storage/index.ts";
import type {
  DivisionMode,
  DivisionRecord,
  DivisionTeam,
  RecordChange,
} from "../../storage/index.ts";
import { divisionRef, profileRef } from "../../classroom/records.ts";
import {
  defaultNewId,
  eligibleOrderedParticipants,
  requiredGuardsForChanges,
  type GroupSnapshot,
  type PreviewPlan,
} from "../participants/model.ts";

export interface DivisionConfig {
  readonly mode: DivisionMode;
  readonly value: number;
}

export interface DivisionPerson {
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
  readonly guest: boolean;
  readonly captured: boolean;
}

export interface DivisionDifference {
  readonly added: readonly DivisionPerson[];
  readonly removed: readonly DivisionPerson[];
}

export interface DivisionPlan extends PreviewPlan {
  readonly division: DivisionRecord;
}

export interface DivisionRefreshPlan extends DivisionPlan {
  readonly difference: DivisionDifference;
}

export interface DivisionOptions {
  readonly newId?: () => string;
  readonly random?: () => number;
}

export interface DivisionForecast {
  readonly eligible: number;
  readonly teamCount: number;
  readonly minTeamSize: number;
  readonly maxTeamSize: number;
  readonly valid: boolean;
}

function parseConfig(config: DivisionConfig): DivisionConfig {
  if (config.mode !== "count" && config.mode !== "size") {
    throw new ValidationError('Division mode must be "count" or "size".');
  }
  if (!Number.isSafeInteger(config.value) || config.value < 1 || config.value > 1000) {
    throw new ValidationError("Division setting must be an integer between 1 and 1000.");
  }
  return config;
}

function buildPlan(snapshot: GroupSnapshot, division: DivisionRecord): DivisionPlan {
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: divisionRef(snapshot.groupId),
      expected: snapshot.division.version,
      value: division,
    },
  ];
  return {
    division,
    fence: snapshot.fence,
    guards: requiredGuardsForChanges(snapshot, changes),
    changes,
  };
}

export function divisionAssignedIds(division: DivisionRecord): ReadonlySet<string> {
  if (division.status !== "realized") {
    return new Set<string>();
  }
  return new Set(division.teams.flatMap((team) => team.participantIds));
}

export function divisionPerson(snapshot: GroupSnapshot, participantId: string): DivisionPerson {
  const profile = snapshot.profiles.get(participantId)?.value;
  if (profile) {
    return {
      participantId,
      displayName: profile.displayName,
      label: profile.label,
      guest: profile.guest,
      captured: false,
    };
  }
  const division = snapshot.division.value;
  const captured =
    division.status === "realized"
      ? division.captured?.find((entry) => entry.participantId === participantId)
      : undefined;
  if (captured) {
    return {
      participantId,
      displayName: captured.displayName,
      label: captured.label,
      guest: captured.guest ?? false,
      captured: true,
    };
  }
  return {
    participantId,
    displayName: "Osoba usunięta",
    label: 0,
    guest: false,
    captured: true,
  };
}

export function formatDivisionPerson(person: DivisionPerson): string {
  const name = person.label > 0 ? `${person.displayName} ${person.label}` : person.displayName;
  const guest = person.guest ? " (gość)" : "";
  const captured = person.captured ? " (usunięta osoba)" : "";
  return `${name}${guest}${captured}`;
}

export function divisionDifference(snapshot: GroupSnapshot): DivisionDifference {
  const division = snapshot.division.value;
  if (division.status !== "realized") {
    return { added: [], removed: [] };
  }
  const eligible = eligibleOrderedParticipants(snapshot);
  const eligibleIds = new Set(eligible.map((person) => person.participantId));
  const assigned = divisionAssignedIds(division);
  const added: DivisionPerson[] = eligible
    .filter((person) => !assigned.has(person.participantId))
    .map((person) => ({
      participantId: person.participantId,
      displayName: person.displayName,
      label: person.label,
      guest: person.guest,
      captured: false,
    }));
  const removed: DivisionPerson[] = [...assigned]
    .filter((participantId) => !eligibleIds.has(participantId))
    .map((participantId) => divisionPerson(snapshot, participantId));
  return { added, removed };
}

export function describeDivisionDifference(difference: DivisionDifference): string {
  const parts: string[] = [];
  if (difference.added.length > 0) {
    parts.push(`dodane: ${difference.added.map(formatDivisionPerson).join(", ")}`);
  }
  if (difference.removed.length > 0) {
    parts.push(`usunięte: ${difference.removed.map(formatDivisionPerson).join(", ")}`);
  }
  return parts.length > 0 ? `Skład się zmienił — ${parts.join("; ")}.` : "Skład jest aktualny.";
}

export function divisionForecast(
  snapshot: GroupSnapshot,
  config: DivisionConfig,
): DivisionForecast {
  let parsed: DivisionConfig;
  try {
    parsed = parseConfig(config);
  } catch {
    return {
      eligible: eligibleOrderedParticipants(snapshot).length,
      teamCount: 0,
      minTeamSize: 0,
      maxTeamSize: 0,
      valid: false,
    };
  }
  const eligible = eligibleOrderedParticipants(snapshot).length;
  if (eligible === 0) {
    return { eligible, teamCount: 0, minTeamSize: 0, maxTeamSize: 0, valid: false };
  }
  if (parsed.mode === "count") {
    const valid = parsed.value <= eligible;
    const base = Math.floor(eligible / parsed.value);
    const extra = eligible % parsed.value;
    return {
      eligible,
      teamCount: parsed.value,
      minTeamSize: base,
      maxTeamSize: base + (extra > 0 ? 1 : 0),
      valid,
    };
  }
  const teamCount = Math.ceil(eligible / parsed.value);
  return {
    eligible,
    teamCount,
    minTeamSize: eligible % parsed.value === 0 ? parsed.value : eligible % parsed.value,
    maxTeamSize: Math.min(parsed.value, eligible),
    valid: true,
  };
}

export function planShuffleDivision(
  snapshot: GroupSnapshot,
  config: DivisionConfig,
  options: DivisionOptions = {},
): DivisionPlan {
  const parsed = parseConfig(config);
  const newId = options.newId ?? defaultNewId;
  const random = options.random ?? Math.random;
  const eligible = eligibleOrderedParticipants(snapshot);
  if (eligible.length === 0) {
    throw new ValidationError("At least one eligible participant is required to form teams.");
  }
  if (parsed.mode === "count" && parsed.value > eligible.length) {
    throw new ValidationError("Team count cannot exceed the number of eligible participants.");
  }
  const targetCount =
    parsed.mode === "count" ? parsed.value : Math.ceil(eligible.length / parsed.value);
  const oldDivision = snapshot.division.value;
  const oldTeams = oldDivision.status === "realized" ? oldDivision.teams : [];
  const oldPins = oldDivision.status === "realized" ? oldDivision.pins : [];
  const oldPinSet = new Set(oldPins);

  const usedIds = new Set<string>(oldTeams.slice(0, targetCount).map((team) => team.teamId));
  const teamIds: string[] = [];
  for (let index = 0; index < targetCount; index += 1) {
    const existing = oldTeams[index]?.teamId;
    if (existing !== undefined) {
      teamIds.push(existing);
      continue;
    }
    const created = newId();
    if (usedIds.has(created)) {
      throw new ValidationError("Generated team ID is already in use.");
    }
    usedIds.add(created);
    teamIds.push(created);
  }

  const assigned: string[][] = teamIds.map(() => []);
  const eligibleIds = new Set(eligible.map((person) => person.participantId));
  const survivingPins = new Set<string>();
  assigned.forEach((bucket, index) => {
    for (const id of oldTeams[index]?.participantIds ?? []) {
      if (oldPinSet.has(id) && eligibleIds.has(id)) {
        bucket.push(id);
        survivingPins.add(id);
      }
    }
  });
  const base = parsed.mode === "count" ? Math.floor(eligible.length / targetCount) : parsed.value;
  // Give the extra places to teams that already need them for pins.
  const capacities = assigned.map((bucket) => Math.max(base, bucket.length));
  let extra = eligible.length - capacities.reduce((sum, size) => sum + size, 0);
  if (
    capacities.some((size) => size > base + (parsed.mode === "count" ? 1 : 0)) ||
    (parsed.mode === "count" && extra < 0)
  ) {
    throw new ValidationError("Pinned participants exceed the selected team capacity.");
  }
  for (let i = 0; extra > 0 && i < targetCount; i++) {
    if (capacities[i] === base) {
      capacities[i] = base + 1;
      extra--;
    }
  }

  const unpinned = eligible
    .map((person) => person.participantId)
    .filter((participantId) => !survivingPins.has(participantId));
  for (let index = unpinned.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const value = unpinned[index]!;
    unpinned[index] = unpinned[swap]!;
    unpinned[swap] = value;
  }
  let cursor = 0;
  for (let index = 0; index < targetCount; index += 1) {
    while (assigned[index]!.length < capacities[index]! && cursor < unpinned.length) {
      assigned[index]!.push(unpinned[cursor]!);
      cursor += 1;
    }
  }

  const teams: DivisionTeam[] = teamIds.map((teamId, index) => ({
    teamId,
    participantIds: assigned[index]!,
  }));
  const division: DivisionRecord = {
    status: "realized",
    mode: parsed.mode,
    value: parsed.value,
    teams,
    pins: oldPins.filter((participantId) => survivingPins.has(participantId)),
  };
  return buildPlan(snapshot, division);
}

export function planRefreshDivision(
  snapshot: GroupSnapshot,
  options: DivisionOptions = {},
): DivisionRefreshPlan | null {
  const division = snapshot.division.value;
  if (division.status !== "realized") {
    return null;
  }
  const difference = divisionDifference(snapshot);
  if (difference.added.length === 0 && difference.removed.length === 0) {
    return null;
  }
  const eligible = eligibleOrderedParticipants(snapshot);
  function preview(next: DivisionRecord): DivisionRefreshPlan {
    const plan = buildPlan(snapshot, next);
    const guards = [...plan.guards];
    for (const { participantId } of [...difference.added, ...difference.removed]) {
      const profile = snapshot.profiles.get(participantId);
      if (profile)
        guards.push({
          target: profileRef(snapshot.groupId, participantId),
          expected: profile.version,
        });
    }
    return { ...plan, guards, difference };
  }
  if (eligible.length === 0) {
    return preview({ status: "empty" });
  }
  const newId = options.newId ?? defaultNewId;
  const eligibleIds = new Set(eligible.map((person) => person.participantId));
  const working: { teamId: string; participantIds: string[] }[] = division.teams.map((team) => ({
    teamId: team.teamId,
    participantIds: team.participantIds.filter((participantId) => eligibleIds.has(participantId)),
  }));
  const usedTeamIds = new Set(working.map((team) => team.teamId));
  const assigned = new Set(working.flatMap((team) => team.participantIds));
  for (const person of eligible) {
    if (assigned.has(person.participantId)) {
      continue;
    }
    let target = -1;
    let smallest = Number.POSITIVE_INFINITY;
    for (let index = 0; index < working.length; index += 1) {
      const length = working[index]!.participantIds.length;
      if (division.mode === "size" && length >= division.value) {
        continue;
      }
      if (length < smallest) {
        smallest = length;
        target = index;
      }
    }
    if (target < 0) {
      const created = newId();
      if (usedTeamIds.has(created)) {
        throw new ValidationError("Generated team ID is already in use.");
      }
      usedTeamIds.add(created);
      working.push({ teamId: created, participantIds: [] });
      target = working.length - 1;
    }
    working[target]!.participantIds.push(person.participantId);
    assigned.add(person.participantId);
  }
  const pins = division.pins.filter((id) => eligibleIds.has(id));
  const next: DivisionRecord = {
    status: "realized",
    mode: division.mode,
    value: division.value,
    teams: working,
    pins,
  };
  return preview(next);
}

export function planMoveDivision(
  snapshot: GroupSnapshot,
  participantId: string,
  toTeamId: string,
): DivisionPlan {
  const division = snapshot.division.value;
  if (division.status !== "realized") {
    throw new ValidationError("No realized division to move participants in.");
  }
  const sourceIndex = division.teams.findIndex((team) =>
    team.participantIds.includes(participantId),
  );
  if (sourceIndex < 0) {
    throw new ValidationError(`Participant ${participantId} is not assigned to a team.`);
  }
  const targetIndex = division.teams.findIndex((team) => team.teamId === toTeamId);
  if (targetIndex < 0) {
    throw new ValidationError(`Team ${toTeamId} does not exist in the division.`);
  }
  if (sourceIndex === targetIndex) {
    throw new ValidationError("Participant is already in that team.");
  }
  if (
    !snapshot.profiles.has(participantId) ||
    snapshot.session.value.absentIds.includes(participantId)
  ) {
    throw new ValidationError("Cannot move an ineligible participant.");
  }
  if (
    division.mode === "size" &&
    division.teams[targetIndex]!.participantIds.length >= division.value
  ) {
    throw new ValidationError("Target team is full.");
  }
  const teams: DivisionTeam[] = division.teams.map((team, index) => {
    if (index === sourceIndex) {
      return {
        teamId: team.teamId,
        participantIds: team.participantIds.filter((id) => id !== participantId),
      };
    }
    if (index === targetIndex) {
      return {
        teamId: team.teamId,
        participantIds: [...team.participantIds, participantId],
      };
    }
    return { teamId: team.teamId, participantIds: [...team.participantIds] };
  });
  return buildPlan(snapshot, { ...division, teams });
}

export function planPinDivision(
  snapshot: GroupSnapshot,
  participantId: string,
  pinned: boolean,
): DivisionPlan | null {
  const division = snapshot.division.value;
  if (division.status !== "realized") {
    throw new ValidationError("No realized division to pin participants in.");
  }
  if (!divisionAssignedIds(division).has(participantId)) {
    throw new ValidationError(`Participant ${participantId} is not assigned to a team.`);
  }
  if (
    pinned &&
    (!snapshot.profiles.has(participantId) ||
      snapshot.session.value.absentIds.includes(participantId))
  ) {
    throw new ValidationError("Cannot pin an ineligible participant.");
  }
  const hasPin = division.pins.includes(participantId);
  if (hasPin === pinned) {
    return null;
  }
  const pins = pinned
    ? [...division.pins, participantId]
    : division.pins.filter((id) => id !== participantId);
  return buildPlan(snapshot, { ...division, pins });
}

export function polishDivisionError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/Pinned participants exceed/i.test(message)) {
    return "Przypięte osoby nie mieszczą się w wybranej liczbie drużyn. Odepnij część osób lub zwiększ limit.";
  }
  if (/Team count cannot exceed|At least one eligible/i.test(message)) {
    return "Za mało obecnych osób do takiego podziału.";
  }
  if (/ineligible participant/i.test(message)) {
    return "Tylko obecną osobę można przenieść lub przypiąć.";
  }
  if (/Target team is full/i.test(message)) {
    return "W tej drużynie nie ma miejsca.";
  }
  if (/already in that team/i.test(message)) {
    return "Ta osoba jest już w tej drużynie.";
  }
  if (/Division (mode|setting)/i.test(message)) {
    return "Podaj liczbę drużyn lub wielkość drużyny od 1 do 1000.";
  }
  if (/requires a class or Składy/i.test(message)) {
    return "Składy działają dla klasy lub listy Składów.";
  }
  if (/missing|incomplete|not live|not assigned|does not exist/i.test(message)) {
    return "Składy zmieniły się w innej karcie. Odśwież dane.";
  }
  return "Nieprawidłowe ustawienie składów. Sprawdź wpisy i spróbuj ponownie.";
}
