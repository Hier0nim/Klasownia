import { ValidationError } from "../../storage/errors.ts";
import type { CapturedProfile, DivisionRecord, DrawRecord } from "../../storage/types.ts";
import {
  divisionRef,
  lifecycleRef,
  profileRef,
  putValueFor,
  refKey,
  scopeRef,
} from "../records.ts";
import { scopeOwner } from "./groups.ts";
import type { PutFor, TransactionView } from "./transaction.ts";
function invalid(message: string): never {
  throw new ValidationError(message);
}
export function drawReferences(
  draw: Extract<DrawRecord, { readonly status: "realized" }>,
): ReadonlySet<string> {
  const references = new Set<string>(draw.queue);
  if (draw.winnerId !== null) {
    references.add(draw.winnerId);
  }
  return references;
}

function profileCaptures(
  draw: DrawRecord | DivisionRecord | undefined,
): ReadonlyMap<string, CapturedProfile> {
  if (!draw || draw.status !== "realized" || !draw.captured) {
    return new Map();
  }
  return new Map(draw.captured.map((entry) => [entry.participantId, entry]));
}

function validateCaptures(
  view: TransactionView,
  groupId: string,
  result: Extract<DrawRecord | DivisionRecord, { readonly status: "realized" }>,
  previousResult: DrawRecord | DivisionRecord | undefined,
): void {
  const kind = "teams" in result ? "division" : "draw";
  const description = `captured profiles for ${kind} in ${groupId}`;
  const membership = view.finalMembership(groupId, description);
  const session = view.finalSession(groupId, description);
  const live = new Set<string>([...membership.ids, ...session.guestIds]);
  const references =
    "teams" in result
      ? new Set(result.teams.flatMap((team) => team.participantIds))
      : drawReferences(result);
  const oldCaptures = profileCaptures(previousResult);
  const captures = profileCaptures(result);
  for (const entry of captures.values()) {
    const participantId = entry.participantId;
    if (!references.has(participantId)) {
      invalid(
        `Captured profile ${participantId} for ${groupId} must be referenced by the ${kind}.`,
      );
    }
    if (live.has(participantId)) {
      invalid(
        `Captured profile ${participantId} for ${groupId} must reference a removed participant.`,
      );
    }
    const profileChange = view.changes.get(refKey(profileRef(groupId, participantId)));
    let expected: Pick<CapturedProfile, "displayName" | "label" | "guest"> | undefined;
    if (profileChange) {
      if (profileChange.op !== "remove") {
        invalid(`Captured profile ${participantId} for ${groupId} requires a profile removal.`);
      }
      expected = view.current(profileRef(groupId, participantId), description);
    }
    if (!expected) {
      const previous = oldCaptures.get(participantId);
      if (!previous) {
        invalid(
          `Captured profile ${participantId} for ${groupId} requires a current profile removal.`,
        );
      }
      expected = previous;
    }
    if (
      entry.displayName !== expected.displayName ||
      entry.label !== expected.label ||
      (kind === "division" && entry.guest !== expected.guest)
    ) {
      invalid(`Captured profile ${participantId} for ${groupId} must match its removed profile.`);
    }
  }
  for (const participantId of references) {
    if (!live.has(participantId) && !captures.has(participantId)) {
      invalid(
        `${kind === "draw" ? "Draw" : "Division"} for ${groupId} references removed participant ${participantId} without captured display info.`,
      );
    }
  }
}

export function validateArrangement(view: TransactionView, change: PutFor<"arrangement">): void {
  if (change.expected !== "absent") invalid("Saved arrangements are immutable.");
  const { sourceGroupId, division, people } = putValueFor<"arrangement">(change);
  const source = view.current(divisionRef(sourceGroupId), "saved arrangement");
  if (
    view.current(lifecycleRef(sourceGroupId), "saved arrangement")?.state !== "active" ||
    JSON.stringify(source) !== JSON.stringify(division)
  ) {
    invalid("An arrangement must copy the current division of an active group.");
  }
  for (const person of people) {
    const current = view.current(
      profileRef(sourceGroupId, person.participantId),
      "saved arrangement",
    );
    if (
      !current ||
      current.displayName !== person.displayName ||
      current.label !== person.label ||
      current.guest !== person.guest
    ) {
      invalid("An arrangement must copy the current profiles.");
    }
  }
}

export function validateDivision(view: TransactionView, change: PutFor<"division">): void {
  const target = change.target;
  const division = putValueFor<"division">(change);
  if (division.status !== "realized") {
    return;
  }
  const scopeRecord = scopeOwner(
    view.requireFinal(scopeRef(target.groupId), "group scope"),
    `scope for ${target.groupId}`,
  );
  if (scopeRecord.scope !== "class" && scopeRecord.tool !== "sklady") {
    invalid(`Division realization for ${target.groupId} requires a class or Składy list scope.`);
  }
  const oldDivision = view.current(target, `division realization for ${target.groupId}`);
  validateCaptures(view, target.groupId, division, oldDivision);
  const session = view.finalSession(target.groupId, "division assignment");
  const previous = oldDivision?.status === "realized" ? oldDivision : undefined;
  const oldTeams = new Map(
    previous?.teams.map((team) => [team.teamId, new Set(team.participantIds)]),
  );
  const removed = profileCaptures(division);
  for (const team of division.teams) {
    for (const id of team.participantIds) {
      if ((session.absent.has(id) || removed.has(id)) && !oldTeams.get(team.teamId)?.has(id)) {
        invalid(`Cannot assign ineligible participant ${id} to a team.`);
      }
    }
  }
  for (const id of division.pins) {
    if (session.absent.has(id) && !previous?.pins.includes(id)) {
      invalid(`Cannot pin absent participant ${id}.`);
    }
  }
}

export function validateDraw(view: TransactionView, change: PutFor<"draw">): void {
  const target = change.target;
  const draw = putValueFor<"draw">(change);
  if (draw.status !== "realized") {
    return;
  }
  const scopeRecord = scopeOwner(
    view.requireFinal(scopeRef(target.groupId), "group scope"),
    `scope for ${target.groupId}`,
  );
  if (scopeRecord.scope !== "class" && scopeRecord.tool !== "losik") {
    invalid(`Draw realization for ${target.groupId} requires a class or Losik list scope.`);
  }
  const oldDraw = view.current(target, `draw realization for ${target.groupId}`);
  if (draw.drawnIds) {
    const previous = new Set(oldDraw?.status === "realized" ? oldDraw.drawnIds : []);
    const members = view.finalMembership(target.groupId, "draw progress");
    const session = view.finalSession(target.groupId, "draw progress");
    const guests = new Set(session.guestIds);
    for (const id of draw.drawnIds) {
      if (
        !previous.has(id) &&
        !guests.has(id) &&
        (!members.set.has(id) || session.absent.has(id))
      ) {
        invalid(`Draw progress for ${target.groupId} includes an ineligible participant.`);
      }
    }
  }
  const sameOutcome =
    oldDraw?.status === "realized" &&
    oldDraw.winnerId === draw.winnerId &&
    oldDraw.queue.length === draw.queue.length &&
    oldDraw.queue.every((id, index) => id === draw.queue[index]);
  if (!sameOutcome) {
    const description = `draw realization for ${target.groupId}`;
    const membership = view.finalMembership(target.groupId, description);
    const session = view.finalSession(target.groupId, description);
    const eligible = new Set(membership.ids.filter((id) => !session.absent.has(id)));
    for (const guestId of session.guestIds) {
      eligible.add(guestId);
    }
    const captured = profileCaptures(draw);
    if (
      draw.winnerId !== null &&
      !eligible.has(draw.winnerId) &&
      !(
        oldDraw?.status === "realized" &&
        oldDraw.winnerId === draw.winnerId &&
        captured.has(draw.winnerId)
      )
    ) {
      invalid(`Draw winner ${draw.winnerId} for ${target.groupId} is not eligible.`);
    }
    const previousQueue = new Set(oldDraw?.status === "realized" ? oldDraw.queue : []);
    for (const queuedId of draw.queue) {
      if (!eligible.has(queuedId) && !(previousQueue.has(queuedId) && captured.has(queuedId))) {
        invalid(`Draw queue entry ${queuedId} for ${target.groupId} is not eligible.`);
      }
    }
  }
  validateCaptures(view, target.groupId, draw, oldDraw);
}
