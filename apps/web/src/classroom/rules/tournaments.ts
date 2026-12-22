import { ValidationError } from "../../storage/errors.ts";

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
