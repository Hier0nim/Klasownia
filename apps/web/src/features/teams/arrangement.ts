import { divisionRef, lifecycleRef, profileRef } from "../../classroom/records.ts";
import { parseGroupName, type GroupSnapshot, type PreviewPlan } from "../participants/model.ts";
import { ValidationError, type TeamSnapshot } from "../../storage/index.ts";

/** Snapshot for a named copy or a Gramy draft. Team order is the saved order. */
export function currentTeams(group: GroupSnapshot) {
  const division = group.division.value;
  if (division.status !== "realized") throw new ValidationError("No current division.");
  const sourceGroupId = group.groupId;
  const people = division.teams
    .flatMap((team) => team.participantIds)
    .flatMap((participantId) => {
      const profile = group.profiles.get(participantId);
      return profile ? [{ participantId, ...profile.value }] : [];
    });
  const snapshot: TeamSnapshot = { sourceGroupId, division: structuredClone(division), people };
  const guards = [
    { target: lifecycleRef(sourceGroupId), expected: group.lifecycle.version },
    { target: divisionRef(sourceGroupId), expected: group.division.version },
    ...people.map(({ participantId }) => ({
      target: profileRef(sourceGroupId, participantId),
      expected: group.profiles.get(participantId)!.version,
    })),
  ];
  return { snapshot, guards, fence: group.fence };
}

export function planArrangement(group: GroupSnapshot, name: string): PreviewPlan {
  const { snapshot, guards, fence } = currentTeams(group);
  return {
    fence,
    guards,
    changes: [
      {
        op: "put",
        expected: "absent",
        target: { kind: "arrangement", arrangementId: crypto.randomUUID() },
        value: { name: parseGroupName(name), ...snapshot },
      },
    ],
  };
}
