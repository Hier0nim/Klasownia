import type {
  CapturedProfile,
  DivisionRecord,
  DrawRecord,
  GroupScope,
  LifecycleRecord,
  LifecycleState,
  MembershipRecord,
  NameRecord,
  OccupancyRecord,
  OrderRecord,
  PlayRecord,
  PlayState,
  ProfileRecord,
  RecordChange,
  RecordGuard,
  ScheduleRecord,
  ScopeRecord,
  ScoreRecord,
  SessionRecord,
} from "../../src/storage/index.ts";

import {
  scopeRef,
  lifecycleRef,
  nameRef,
  membershipRef,
  orderRef,
  sessionRef,
  profileRef,
  quickRef,
  drawRef,
  divisionRef,
  playRef,
  scheduleRef,
  occupancyRef,
  scoreRef,
} from "../../src/classroom/records.ts";

export {
  scopeRef,
  lifecycleRef,
  nameRef,
  membershipRef,
  orderRef,
  sessionRef,
  profileRef,
  quickRef,
  drawRef,
  divisionRef,
  playRef,
  scheduleRef,
  occupancyRef,
  scoreRef,
};

export function uuid(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
}

export function scopeValue(
  scope: GroupScope = "named",
  tool: string | null = scope === "class" ? null : "losik",
): ScopeRecord {
  return { scope, tool };
}

export function nameValue(name: string | null = "Lista"): NameRecord {
  return { name };
}

export function lifecycleValue(state: LifecycleState = "active"): LifecycleRecord {
  return { state };
}

export function membershipValue(participantIds: readonly string[] = []): MembershipRecord {
  return { participantIds };
}

export function orderValue(participantIds: readonly string[] = []): OrderRecord {
  return { participantIds };
}

export function sessionValue(
  absentIds: readonly string[] = [],
  guestIds: readonly string[] = [],
): SessionRecord {
  return { absentIds, guestIds };
}

export function profileValue(displayName: string, guest = false, label = 1): ProfileRecord {
  return { displayName, label, guest };
}

export function emptyDraw(): DrawRecord {
  return { status: "empty" };
}

export function emptyDivision(): DivisionRecord {
  return { status: "empty" };
}

export function drawValue(
  winnerId: string | null = null,
  queue: readonly string[] = [],
  noRepeat = 0,
  captured?: readonly CapturedProfile[],
): DrawRecord {
  return {
    status: "realized",
    winnerId,
    queue,
    noRepeat,
    ...(captured === undefined ? {} : { captured }),
  };
}

export function playValue(state: PlayState = "open"): PlayRecord {
  return { state };
}

export function scheduleValue(matchIds: readonly string[] = []): ScheduleRecord {
  return { matchIds };
}

export function occupancyValue(slotIndices: readonly number[] = []): OccupancyRecord {
  return { slotIndices };
}

export function scoreValue(home: number, away: number): ScoreRecord {
  return { home, away };
}

export function groupInitChanges(
  groupId: string,
  participantId: string,
  displayName: string,
  scope: ScopeRecord = scopeValue("named", "losik"),
  name: string | null = scope.scope === "quick"
    ? null
    : scope.scope === "class"
      ? "Klasa"
      : "Lista",
  label = 1,
): readonly RecordChange[] {
  return [
    { op: "put", target: scopeRef(groupId), expected: "absent", value: scope },
    {
      op: "put",
      target: lifecycleRef(groupId),
      expected: "absent",
      value: lifecycleValue("active"),
    },
    {
      op: "put",
      target: nameRef(groupId),
      expected: "absent",
      value: nameValue(name),
    },
    {
      op: "put",
      target: membershipRef(groupId),
      expected: "absent",
      value: membershipValue([participantId]),
    },
    {
      op: "put",
      target: orderRef(groupId),
      expected: "absent",
      value: orderValue([participantId]),
    },
    {
      op: "put",
      target: sessionRef(groupId),
      expected: "absent",
      value: sessionValue(),
    },
    {
      op: "put",
      target: drawRef(groupId),
      expected: "absent",
      value: emptyDraw(),
    },
    {
      op: "put",
      target: divisionRef(groupId),
      expected: "absent",
      value: emptyDivision(),
    },
    {
      op: "put",
      target: profileRef(groupId, participantId),
      expected: "absent",
      value: profileValue(displayName, false, label),
    },
  ];
}

export function groupProfileGuards(groupId: string, version: string): readonly RecordGuard[] {
  return [
    { target: scopeRef(groupId), expected: version },
    { target: lifecycleRef(groupId), expected: version },
    { target: membershipRef(groupId), expected: version },
  ];
}

export function groupDrawGuards(groupId: string, version: string): readonly RecordGuard[] {
  return [
    ...groupProfileGuards(groupId, version),
    { target: orderRef(groupId), expected: version },
    { target: sessionRef(groupId), expected: version },
  ];
}

export function tournamentInitChanges(
  tournamentId: string,
  matchId: string,
): readonly RecordChange[] {
  return [
    {
      op: "put",
      target: playRef(tournamentId),
      expected: "absent",
      value: playValue("open"),
    },
    {
      op: "put",
      target: scheduleRef(tournamentId),
      expected: "absent",
      value: scheduleValue([matchId]),
    },
    {
      op: "put",
      target: occupancyRef(tournamentId),
      expected: "absent",
      value: occupancyValue([0, 1]),
    },
    {
      op: "put",
      target: scoreRef(tournamentId, matchId),
      expected: "absent",
      value: scoreValue(0, 0),
    },
  ];
}

export function tournamentScoreGuards(
  tournamentId: string,
  version: string,
): readonly RecordGuard[] {
  return [
    { target: playRef(tournamentId), expected: version },
    { target: scheduleRef(tournamentId), expected: version },
    { target: occupancyRef(tournamentId), expected: version },
  ];
}
