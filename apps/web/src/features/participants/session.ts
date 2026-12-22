import { ValidationError } from "../../storage/index.ts";
import { attendanceQueue } from "../losik/turns.ts";
import type {
  ClassroomStore,
  CommitResult,
  DrawRecord,
  ProfileRecord,
  RecordChange,
} from "../../storage/index.ts";
import {
  divisionRef,
  drawRef,
  membershipRef,
  orderRef,
  profileRef,
  sessionRef,
} from "../../classroom/records.ts";
import {
  defaultNewId,
  maxProfileLabel,
  matchesParticipant,
  observeGroup,
  orderedMembers,
  orderedParticipants,
  parseParticipantName,
  requiredGuardsForChanges,
  sameSequence,
  transactGroupChanges,
  updateDivisionForRemovedProfiles,
  updateDrawForRemovedProfiles,
  type GroupSnapshot,
  type ObservedValue,
  type ParticipantCreationOptions,
  type ParticipantView,
  type PreviewPlan,
} from "./model.ts";

export interface GuestAddition {
  readonly participantId: string;
  readonly commit: CommitResult;
}

export interface NewLessonPreview extends PreviewPlan {
  readonly groupId: string;
  readonly restoredCount: number;
  readonly removedGuestCount: number;
  readonly removedGuestIds: readonly string[];
  readonly restoredMembers: readonly ParticipantView[];
  readonly removedGuests: readonly ParticipantView[];
  readonly draw: DrawRecord;
}

function requireGuest(
  snapshot: GroupSnapshot,
  participantId: string,
): ObservedValue<ProfileRecord> {
  if (!snapshot.session.value.guestIds.includes(participantId)) {
    throw new ValidationError(
      `Participant ${participantId} is not an active guest in group ${snapshot.groupId}.`,
    );
  }
  const profile = snapshot.profiles.get(participantId);
  if (!profile || !profile.value.guest) {
    throw new ValidationError(
      `Guest ${participantId} in group ${snapshot.groupId} has no guest profile.`,
    );
  }
  return profile;
}

export async function renameParticipant(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  participantId: string,
  displayName: string,
): Promise<CommitResult | null> {
  const profile = snapshot.profiles.get(participantId);
  if (!profile) {
    throw new ValidationError(
      `Participant ${participantId} is not live in group ${snapshot.groupId}.`,
    );
  }
  const nextName = parseParticipantName(displayName);
  if (profile.value.displayName === nextName) {
    return null;
  }
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: profileRef(snapshot.groupId, participantId),
      expected: profile.version,
      value: {
        displayName: nextName,
        label: profile.value.label,
        guest: profile.value.guest,
      },
    },
  ];
  return await transactGroupChanges(store, snapshot, changes);
}

export async function setAbsent(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  participantIds: readonly string[],
  absent: boolean,
): Promise<CommitResult | null> {
  const members = new Set(snapshot.membership.value.participantIds);
  for (const participantId of participantIds) {
    if (!members.has(participantId)) {
      throw new ValidationError(
        `Participant ${participantId} is not a member of group ${snapshot.groupId}.`,
      );
    }
  }
  const wanted = new Set(snapshot.session.value.absentIds);
  for (const participantId of participantIds) {
    if (absent) {
      wanted.add(participantId);
    } else {
      wanted.delete(participantId);
    }
  }
  const previous = snapshot.session.value.absentIds;
  const nextAbsent = [...wanted];
  if (sameSequence(previous, nextAbsent)) {
    return null;
  }
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: sessionRef(snapshot.groupId),
      expected: snapshot.session.version,
      value: {
        absentIds: nextAbsent,
        guestIds: [...snapshot.session.value.guestIds],
      },
    },
  ];
  return await transactGroupChanges(store, snapshot, changes);
}

export async function setFilteredAbsent(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  query: string,
  absent: boolean,
): Promise<CommitResult | null> {
  const matching = orderedMembers(snapshot)
    .filter((participant) => matchesParticipant(participant, query))
    .map((participant) => participant.participantId);
  return matching.length === 0 ? null : await setAbsent(store, snapshot, matching, absent);
}

export async function addGuest(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  displayName: string,
  options: ParticipantCreationOptions = {},
): Promise<GuestAddition> {
  const newId = options.newId ?? defaultNewId;
  const nextName = parseParticipantName(displayName);
  const participantId = newId();
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: sessionRef(snapshot.groupId),
      expected: snapshot.session.version,
      value: {
        absentIds: [...snapshot.session.value.absentIds],
        guestIds: [...snapshot.session.value.guestIds, participantId],
      },
    },
    {
      op: "put",
      target: profileRef(snapshot.groupId, participantId),
      expected: "absent",
      value: {
        displayName: nextName,
        label: maxProfileLabel(snapshot.profiles) + 1,
        guest: true,
      },
    },
  ];
  const commit = await transactGroupChanges(store, snapshot, changes);
  return { participantId, commit };
}

export async function removeGuest(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  participantId: string,
): Promise<CommitResult> {
  const profile = requireGuest(snapshot, participantId);
  const changes: RecordChange[] = [
    {
      op: "put",
      target: sessionRef(snapshot.groupId),
      expected: snapshot.session.version,
      value: {
        absentIds: [...snapshot.session.value.absentIds],
        guestIds: snapshot.session.value.guestIds.filter((id) => id !== participantId),
      },
    },
    {
      op: "remove",
      target: profileRef(snapshot.groupId, participantId),
      expected: profile.version,
    },
  ];
  const nextDraw = updateDrawForRemovedProfiles(
    snapshot.draw.value,
    new Map([[participantId, profile.value]]),
  );
  if (nextDraw !== null) {
    changes.push({
      op: "put",
      target: drawRef(snapshot.groupId),
      expected: snapshot.draw.version,
      value: nextDraw,
    });
  }
  const nextDivision = updateDivisionForRemovedProfiles(
    snapshot.division.value,
    new Map([[participantId, profile.value]]),
  );
  if (nextDivision !== null) {
    changes.push({
      op: "put",
      target: divisionRef(snapshot.groupId),
      expected: snapshot.division.version,
      value: nextDivision,
    });
  }
  return await transactGroupChanges(store, snapshot, changes);
}

export async function promoteGuest(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  participantId: string,
): Promise<CommitResult> {
  const profile = requireGuest(snapshot, participantId);
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: membershipRef(snapshot.groupId),
      expected: snapshot.membership.version,
      value: {
        participantIds: [...snapshot.membership.value.participantIds, participantId],
      },
    },
    {
      op: "put",
      target: orderRef(snapshot.groupId),
      expected: snapshot.order.version,
      value: {
        participantIds: [...snapshot.order.value.participantIds, participantId],
      },
    },
    {
      op: "put",
      target: sessionRef(snapshot.groupId),
      expected: snapshot.session.version,
      value: {
        absentIds: [...snapshot.session.value.absentIds],
        guestIds: snapshot.session.value.guestIds.filter((id) => id !== participantId),
      },
    },
    {
      op: "put",
      target: profileRef(snapshot.groupId, participantId),
      expected: profile.version,
      value: {
        displayName: profile.value.displayName,
        label: profile.value.label,
        guest: false,
      },
    },
  ];
  return await transactGroupChanges(store, snapshot, changes);
}

export async function previewNewLesson(
  store: ClassroomStore,
  groupId: string,
): Promise<NewLessonPreview> {
  const snapshot = await observeGroup(store, groupId);
  return attendancePlan(snapshot, new Set(), [], snapshot.session.value.guestIds);
}

/** Stage all changes against the session shown when the editor opened. */
export function attendancePlan(
  snapshot: GroupSnapshot,
  absent: ReadonlySet<string>,
  additions: readonly { id: string; name: string }[],
  removed: readonly string[],
): NewLessonPreview {
  const { groupId } = snapshot;
  const oldSession = snapshot.session.value;
  const removedGuestIds = [...removed];
  const removedGuestSet = new Set(removedGuestIds);
  const changes: RecordChange[] = [];
  const guestIds = oldSession.guestIds.filter((id) => !removedGuestSet.has(id));
  let label = maxProfileLabel(snapshot.profiles);
  for (const person of additions) {
    guestIds.push(person.id);
    changes.push({
      op: "put",
      target: profileRef(groupId, person.id),
      expected: "absent",
      value: {
        displayName: parseParticipantName(person.name),
        guest: true,
        label: ++label,
      },
    });
  }
  const absentIds = [...absent].filter((id) => !removedGuestSet.has(id));
  if (
    !sameSequence(oldSession.absentIds, absentIds) ||
    removedGuestIds.length ||
    additions.length
  ) {
    changes.push({
      op: "put",
      target: sessionRef(groupId),
      expected: snapshot.session.version,
      value: { absentIds, guestIds },
    });
  }

  const removedProfiles = new Map<string, ProfileRecord>();
  for (const guestId of removedGuestIds) {
    const profile = snapshot.profiles.get(guestId);
    if (!profile || !profile.value.guest) {
      throw new ValidationError(`Guest ${guestId} in group ${groupId} has no guest profile.`);
    }
    removedProfiles.set(guestId, profile.value);
    changes.push({
      op: "remove",
      target: profileRef(groupId, guestId),
      expected: profile.version,
    });
  }

  let nextDraw = updateDrawForRemovedProfiles(snapshot.draw.value, removedProfiles);
  const draw = nextDraw ?? snapshot.draw.value;
  const members = snapshot.order.value.participantIds.filter((id) => !absent.has(id));
  if (changes.length && draw.status === "realized") {
    const present = new Set([...members, ...guestIds]);
    // Keep captured names in the saved result, outside the visible queue.
    const captured = new Set(draw.captured?.map((p) => p.participantId));
    for (const id of draw.queue) if (captured.has(id)) present.add(id);
    const queue = attendanceQueue(draw.queue, draw.served ?? [], present);
    const winnerId = draw.winnerId && absent.has(draw.winnerId) ? null : draw.winnerId;
    if (winnerId !== draw.winnerId || !sameSequence(queue, draw.queue))
      nextDraw = { ...draw, winnerId, queue };
  }
  if (nextDraw !== null) {
    changes.push({
      op: "put",
      target: drawRef(groupId),
      expected: snapshot.draw.version,
      value: nextDraw,
    });
  }
  let nextDivision = updateDivisionForRemovedProfiles(snapshot.division.value, removedProfiles);
  const division = nextDivision ?? snapshot.division.value;
  if (changes.length && division.status === "realized") {
    // A new permanent member waits for roster refresh. Returning pupils and guests join now.
    const returning = new Set(oldSession.absentIds);
    const hidden = new Set(division.captured?.filter((p) => p.guest).map((p) => p.participantId));
    const teams = division.teams.map((team) => ({
      ...team,
      participantIds: team.participantIds.filter((id) => !absent.has(id) && !returning.has(id)),
    }));
    const assigned = new Set(teams.flatMap((team) => team.participantIds));
    const sizes = teams.map((team) => team.participantIds.filter((id) => !hidden.has(id)).length);
    for (const id of [...members.filter((id) => returning.has(id)), ...guestIds]) {
      if (assigned.has(id)) continue;
      const smallest = sizes.indexOf(Math.min(...sizes));
      teams[smallest]!.participantIds.push(id);
      sizes[smallest]!++;
    }
    const pins = division.pins.filter((id) => !absent.has(id) && !returning.has(id));
    if (
      pins.length !== division.pins.length ||
      teams.some((team, i) => !sameSequence(team.participantIds, division.teams[i]!.participantIds))
    ) {
      const value =
        division.mode === "size"
          ? Math.max(division.value, ...teams.map((t) => t.participantIds.length))
          : division.value;
      nextDivision = { ...division, teams, value, pins };
    }
  }
  if (nextDivision !== null) {
    changes.push({
      op: "put",
      target: divisionRef(groupId),
      expected: snapshot.division.version,
      value: nextDivision,
    });
  }

  const participants = orderedParticipants(snapshot);
  return {
    groupId,
    fence: snapshot.fence,
    guards: requiredGuardsForChanges(snapshot, changes, true),
    changes,
    restoredCount: oldSession.absentIds.filter((id) => !absent.has(id)).length,
    removedGuestCount: removedGuestIds.length,
    removedGuestIds,
    restoredMembers: participants.filter(
      (participant) =>
        !participant.guest && participant.absent && !absent.has(participant.participantId),
    ),
    removedGuests: participants.filter(
      (participant) => participant.guest && removedGuestSet.has(participant.participantId),
    ),
    draw: snapshot.draw.value,
  };
}
