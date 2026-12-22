import type {
  ClassroomStore,
  ObservedRecordFor,
  RecordChange,
  RecordGuard,
  RefOf,
  ScopedRefOf,
  StoredRecordFor,
} from "../../../src/storage/index.ts";

const group = "00000000-0000-4000-8000-000000000001";
const participant = "00000000-0000-4000-8000-000000000002";
const tournament = "00000000-0000-4000-8000-000000000003";
const match = "00000000-0000-4000-8000-000000000004";

export const profilePut: RecordChange = {
  op: "put",
  target: { kind: "profile", groupId: group, participantId: participant },
  expected: "absent",
  value: { displayName: "Ola", label: 1, guest: false },
};

// @ts-expect-error profile target cannot carry a score value
export const mismatchedProfilePut: RecordChange = {
  op: "put",
  target: { kind: "profile", groupId: group, participantId: participant },
  expected: "absent",
  value: { home: 0, away: 0 },
};

// @ts-expect-error score target cannot carry a profile value
export const mismatchedScorePut: RecordChange = {
  op: "put",
  target: { kind: "score", tournamentId: tournament, matchId: match },
  expected: "absent",
  value: { displayName: "Ola", label: 1, guest: false },
};

export const storedProfile: StoredRecordFor<"profile"> = {
  kind: "profile",
  target: { kind: "profile", groupId: group, participantId: participant },
  value: { displayName: "Ola", label: 1, guest: false },
  version: group,
};

// @ts-expect-error profile record value does not expose score fields
export const profileValueHome: number = storedProfile.value.home;

export const scopeTarget: RefOf<"scope"> = { kind: "scope", groupId: group };

export const badScopeTarget: RefOf<"scope"> = {
  kind: "scope",
  groupId: group,
  // @ts-expect-error scope ref does not accept participantId
  participantId: participant,
};

export const scoreScope: ScopedRefOf<"score"> = { kind: "score", tournamentId: tournament };

export const badScoreScope: ScopedRefOf<"score"> = {
  kind: "score",
  tournamentId: tournament,
  // @ts-expect-error score scope ref does not include matchId
  matchId: match,
};

export const badGuard: RecordGuard = {
  target: { kind: "scope", groupId: group },
  // @ts-expect-error guard expected version must be a string or absent
  expected: 42,
};

export function unionStoredField(record: StoredRecordFor<"profile" | "score">): number {
  if (record.kind === "profile") {
    const name: string = record.value.displayName;
    // @ts-expect-error profile variant cannot access score fields
    const home: number = record.value.home;
    return name.length + home;
  }
  return record.value.home;
}

export const mixedStored: StoredRecordFor<"profile" | "score"> = {
  kind: "profile",
  target: { kind: "profile", groupId: group, participantId: participant },
  // @ts-expect-error profile variant cannot carry a score value
  value: { home: 0, away: 0 },
  version: group,
};

export function unionObservedField(record: ObservedRecordFor<"profile" | "score">): number {
  if (record.kind === "profile" && record.status === "present") {
    const name: string = record.value.displayName;
    // @ts-expect-error observed profile variant cannot access score fields
    const home: number = record.value.home;
    return name.length + home;
  }
  if (record.kind === "score" && record.status === "present") {
    return record.value.home;
  }
  return 0;
}

export const mixedObserved: ObservedRecordFor<"profile" | "score"> = {
  kind: "profile",
  status: "present",
  target: { kind: "profile", groupId: group, participantId: participant },
  // @ts-expect-error observed profile variant cannot carry a score value
  value: { home: 0, away: 0 },
  version: group,
};

export async function readUnionRecord(
  store: ClassroomStore,
  ref: RefOf<"profile"> | RefOf<"score">,
): Promise<StoredRecordFor<"profile" | "score"> | undefined> {
  return store.read(ref);
}

// @ts-expect-error quick slots are durable and cannot be removed
export const quickRemoval: RecordChange = {
  op: "remove",
  target: { kind: "quick", tool: "losik" as const },
  expected: group,
};

// @ts-expect-error timer is a durable singleton and cannot be removed
export const timerRemoval: RecordChange = {
  op: "remove",
  target: { kind: "timer" },
  expected: group,
};

// @ts-expect-error retained score records cannot be removed
export const scoreRemoval: RecordChange = {
  op: "remove",
  target: { kind: "score", tournamentId: tournament, matchId: match },
  expected: group,
};

// @ts-expect-error retained play lifecycle records cannot be removed
export const playRemoval: RecordChange = {
  op: "remove",
  target: { kind: "play", tournamentId: tournament },
  expected: group,
};
