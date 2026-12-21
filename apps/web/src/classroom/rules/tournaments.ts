import { ValidationError } from "../../storage/errors.ts";
import type { RecordPut } from "../../storage/types.ts";
import type { TransactionView } from "./transaction.ts";
import { absentPut, occupancyRef, playRef, refKey, scheduleRef, scoreRef } from "../records.ts";

function validOccupancy(indices: readonly number[]) {
  return indices.length >= 2 && new Set(indices).size === indices.length;
}

/** A saved tournament may already have scores, but its schedule and slots must still be valid. */
export function validateTournamentLayout(
  id: string,
  matchIds: readonly string[],
  slotIndices: readonly number[],
) {
  const matches = new Set(matchIds);
  if (matches.size !== matchIds.length) {
    throw new ValidationError(
      `Tournament initialization for ${id} must list each schedule match once.`,
    );
  }
  if (!validOccupancy(slotIndices)) {
    throw new ValidationError(
      `Tournament initialization for ${id} requires valid distinct occupied slots.`,
    );
  }
  return matches;
}

function validateInitialization(view: TransactionView, id: string) {
  const { changes } = view;
  const prefix = `Tournament initialization for ${id}`;
  if (!absentPut(changes.get(refKey(scheduleRef(id))))) {
    throw new ValidationError(`${prefix} must create its schedule.`);
  }
  if (!absentPut(changes.get(refKey(occupancyRef(id))))) {
    throw new ValidationError(`${prefix} must create its occupancy.`);
  }
  const { matchIds } = view.requireFinal(scheduleRef(id), "tournament schedule");
  const matches = validateTournamentLayout(
    id,
    matchIds,
    view.requireFinal(occupancyRef(id), "tournament occupancy").slotIndices,
  );
  for (const matchId of matches) {
    if (!absentPut(changes.get(refKey(scoreRef(id, matchId))))) {
      throw new ValidationError(`${prefix} must create a matching score for ${matchId}.`);
    }
  }
  for (const { target } of changes.values()) {
    if (target.kind === "score" && target.tournamentId === id && !matches.has(target.matchId)) {
      throw new ValidationError(`${prefix} created a score outside its schedule.`);
    }
  }
}

export function validateTournament(view: TransactionView, change: RecordPut) {
  const { target, expected } = change;
  if (!("tournamentId" in target)) throw new ValidationError("Expected a tournament record.");
  const id = target.tournamentId;
  if (
    target.kind !== "play" &&
    expected === "absent" &&
    !absentPut(view.changes.get(refKey(playRef(id))))
  ) {
    throw new ValidationError(
      `Late ${target.kind} initialization for ${id} requires complete tournament initialization in one transaction.`,
    );
  }
  switch (target.kind) {
    case "play": {
      if (view.requireFinal(target, "play").state === "completed") {
        throw new ValidationError(`Completion for ${id} requires a frozen result.`);
      }
      if (view.current(target, "play")?.state === "completed") {
        throw new ValidationError(
          `Completed play lifecycle for ${id} is terminal and cannot be reopened.`,
        );
      }
      if (expected === "absent") validateInitialization(view, id);
      return;
    }
    case "schedule": {
      if (expected === "absent") return;
      const before = view.current(target, "schedule")?.matchIds;
      const after = view.requireFinal(target, "schedule").matchIds;
      if (!before)
        throw new ValidationError(`Schedule update for ${id} requires an existing schedule.`);
      const matches = new Set(after);
      if (
        before.length !== after.length ||
        matches.size !== after.length ||
        before.some((match) => !matches.has(match))
      ) {
        throw new ValidationError(`Established schedule match membership for ${id} cannot change.`);
      }
      return;
    }
    case "occupancy": {
      const after = view.requireFinal(target, "occupancy").slotIndices;
      if (!validOccupancy(after)) {
        throw new ValidationError(
          `Occupancy for ${id} requires at least two distinct occupied slots.`,
        );
      }
      if (expected === "absent") return;
      const before = view.current(target, "occupancy")?.slotIndices;
      if (!before)
        throw new ValidationError(`Occupancy update for ${id} requires an existing occupancy.`);
      if (before.length !== after.length || !after.every((slot) => before.includes(slot))) {
        throw new ValidationError(`Occupied slot indices for ${id} cannot change.`);
      }
      return;
    }
    case "score": {
      const score = view.requireFinal(target, "score");
      if (expected === "absent" && (score.home !== 0 || score.away !== 0)) {
        throw new ValidationError(
          `Tournament initialization for ${id} requires zero initial scores for ${target.matchId}.`,
        );
      }
      const previous = view.current(playRef(id), "score");
      if (previous && previous.state !== "open") {
        throw new ValidationError(`Score for ${id} requires an existing open play lifecycle.`);
      }
      if (view.requireFinal(playRef(id), "tournament play").state !== "open") {
        throw new ValidationError(`Score for ${id} requires an open play lifecycle.`);
      }
      if (
        !view.requireFinal(scheduleRef(id), "tournament schedule").matchIds.includes(target.matchId)
      ) {
        throw new ValidationError(
          `Score for ${id}/${target.matchId} requires the match in the same tournament schedule.`,
        );
      }
      if (
        !validOccupancy(view.requireFinal(occupancyRef(id), "tournament occupancy").slotIndices)
      ) {
        throw new ValidationError(`Score for ${id}/${target.matchId} requires valid occupancy.`);
      }
    }
  }
}
