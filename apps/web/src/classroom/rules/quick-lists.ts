import { ValidationError } from "../../storage/errors.ts";
import type { RefOf } from "../../storage/types.ts";
import type { TransactionView } from "./transaction.ts";
import { absentPut, refKey, scopeRef } from "../records.ts";

/** Validate both directions: the tool points to the group and the group belongs to the tool. */
export function validateQuickLinks(view: TransactionView): void {
  let slot: RefOf<"quick"> | undefined;
  for (const { target } of view.changes.values()) {
    if (target.kind !== "quick") continue;
    if (slot)
      throw new ValidationError("Quick slot transition must update only one slot per transaction.");
    slot = target;
  }

  const before = slot ? view.current(slot, "quick slot")?.groupId : undefined;
  const after = slot ? view.requireFinal(slot, "quick slot").groupId : undefined;
  let cabinetGroup = after;
  if (slot) {
    if (before === undefined)
      throw new ValidationError("Quick slots are initialized only by storage opening.");
    if (before === after)
      throw new ValidationError(`Quick slot ${slot.tool} update must change its group pointer.`);
    if (before !== null) {
      const ref = scopeRef(before);
      const scope = view.current(ref, "previous quick group");
      if (scope?.scope !== "quick" || scope.tool !== slot.tool) {
        throw new ValidationError(
          `Quick slot ${slot.tool} does not match previous group ${before}.`,
        );
      }
      const retained = view.final(ref, "previous quick group");
      if (retained?.scope === "quick") {
        throw new ValidationError(
          `Replacing quick group ${before} requires naming, promoting or deleting it.`,
        );
      }
      if (!after && retained) cabinetGroup = before;
    }
    if (after != null) {
      const ref = scopeRef(after);
      if (!absentPut(view.changes.get(refKey(ref)))) {
        throw new ValidationError(
          `Quick slot ${slot.tool} can point only to a newly created quick group.`,
        );
      }
      const scope = view.requireFinal(ref, "new quick group");
      if (scope.scope !== "quick" || scope.tool !== slot.tool) {
        throw new ValidationError(
          `Quick slot ${slot.tool} requires ${after} to have matching quick scope.`,
        );
      }
    }
  }

  let attached = false;
  for (const { target } of view.changes.values()) {
    if (target.kind === "quick") continue;
    if (!attached && slot?.tool === "gramy" && after && target.kind === "game") {
      const game = view.final(target, "quick list attachment");
      if (game?.data.stage === "setup" && game.roster?.classId === after) {
        attached = true;
        continue;
      }
    }
    if (!attached && slot?.tool === "ocenomat" && cabinetGroup && target.kind === "cabinet") {
      const cabinet = view.final(target, "quick list attachment");
      if (cabinet?.session?.rosterKey === "class:" + cabinetGroup) {
        attached = true;
        continue;
      }
    }
    if (
      slot &&
      (!("groupId" in target) || (target.groupId !== before && target.groupId !== after))
    ) {
      throw new ValidationError(
        `Quick slot transition for ${slot.tool} cannot combine unrelated changes.`,
      );
    }
    if (target.kind !== "scope") continue;
    const previous = view.current(target, "previous group scope");
    const next = view.final(target, "new group scope");
    if (
      previous?.scope === "quick" &&
      (slot?.tool !== previous.tool || before !== target.groupId)
    ) {
      throw new ValidationError(
        `Leaving quick scope for ${target.groupId} requires releasing its quick slot.`,
      );
    }
    if (next?.scope === "quick" && (slot?.tool !== next.tool || after !== target.groupId)) {
      throw new ValidationError(
        `Creating quick group ${target.groupId} requires its quick slot to point to it.`,
      );
    }
  }
}
