import { ValidationError } from "../../storage/errors.ts";
import {
  GROUP_RECORD_KINDS,
  TOOL_OWNERS,
  type ToolOwner,
  type GroupScope,
  type ScopeRecord,
  type RecordChange,
  type RecordRef,
  type RecordKind,
  type RefOf,
} from "../../storage/types.ts";
import type { TransactionView } from "./transaction.ts";
import {
  membershipRef,
  profileRef,
  putValueFor,
  refKey,
  scopeRef,
  sessionRef,
} from "../records.ts";
type ChangeFor<K extends RecordKind> = Extract<RecordChange, { readonly target: RefOf<K> }>;
function invalid(message: string): never {
  throw new ValidationError(message);
}
export function scopeOwner(
  record: ScopeRecord,
  label: string,
): { readonly scope: GroupScope; readonly tool: ToolOwner | null } {
  if (record.scope === "class") {
    if (record.tool !== null) {
      invalid(`${label} class scope must not have a tool owner.`);
    }
    return { scope: record.scope, tool: null };
  }
  if (record.tool === null || !TOOL_OWNERS.includes(record.tool as ToolOwner)) {
    invalid(
      `${label} ${record.scope} scope requires an explicit tool owner in losik, sklady, gramy or ocenomat.`,
    );
  }
  return { scope: record.scope, tool: record.tool as ToolOwner };
}

export function groupCoreRefs(groupId: string): readonly RecordRef[] {
  return GROUP_RECORD_KINDS.filter((kind) => kind !== "scope").map((kind) => ({ kind, groupId }));
}

/** A quick list may be replaced in the same transaction that deletes its previous group. */
export function validateGroupDeletion(view: TransactionView): void {
  const scopeRemovals = [...view.changes.values()].filter(
    (change): change is ChangeFor<"scope"> =>
      change.op === "remove" && change.target.kind === "scope",
  );
  if (scopeRemovals.length === 0) {
    return;
  }
  if (scopeRemovals.length > 1) {
    invalid("Unsupported combined group deletion: delete one group per transaction.");
  }
  const scopeRemoval = scopeRemovals[0]!;
  const groupId = scopeRemoval.target.groupId;
  const currentScope = view.current(scopeRef(groupId), `deletion scope for ${groupId}`);
  if (!currentScope) {
    invalid(`Complete group deletion for ${groupId} requires its current scope.`);
  }
  const oldScope = scopeOwner(currentScope, `deletion scope for ${groupId}`);
  if (!view.guarded(membershipRef(groupId))) {
    invalid(`Complete group deletion for ${groupId} requires current membership.`);
  }
  if (!view.guarded(sessionRef(groupId))) {
    invalid(`Complete group deletion for ${groupId} requires current session.`);
  }
  const oldMembership =
    view.current(membershipRef(groupId), `group deletion for ${groupId}`) ??
    invalid(`Complete group deletion for ${groupId} requires current membership.`);
  const oldSession =
    view.current(sessionRef(groupId), `group deletion for ${groupId}`) ??
    invalid(`Complete group deletion for ${groupId} requires current session.`);

  const requiredRefs: RecordRef[] = [scopeRef(groupId), ...groupCoreRefs(groupId)];
  const profileIds = new Set<string>([...oldMembership.participantIds, ...oldSession.guestIds]);
  for (const participantId of profileIds) {
    requiredRefs.push(profileRef(groupId, participantId));
  }
  const requiredKeys = new Set(requiredRefs.map(refKey));
  for (const ref of requiredRefs) {
    const change = view.changes.get(refKey(ref));
    if (!change || change.op !== "remove") {
      invalid(
        `Complete group deletion for ${groupId} must remove ${refKey(ref)} with its reviewed version.`,
      );
    }
  }

  for (const change of view.changes.values()) {
    if ("groupId" in change.target && change.target.groupId === groupId) {
      if (change.op !== "remove" || !requiredKeys.has(refKey(change.target))) {
        invalid(`Complete group deletion for ${groupId} cannot combine ${refKey(change.target)}.`);
      }
    }
    if (
      "tournamentId" in change.target ||
      change.target.kind === "timer" ||
      change.target.kind === "arrangement" ||
      // validateQuickLinks checks the attached draft or cabinet against the replacement pointer.
      ((change.target.kind === "game" || change.target.kind === "cabinet") &&
        oldScope.scope !== "quick")
    ) {
      invalid(
        `Unsupported combined ${change.target.kind} change during group deletion for ${groupId}.`,
      );
    }
  }

  const newGroupIds = new Set<string>();
  for (const change of view.changes.values()) {
    if (
      "groupId" in change.target &&
      change.target.groupId !== groupId &&
      change.op === "put" &&
      change.expected === "absent"
    ) {
      newGroupIds.add(change.target.groupId);
    }
  }

  const quickChanges = [...view.changes.values()].filter(
    (change): change is ChangeFor<"quick"> => change.target.kind === "quick",
  );
  if (oldScope.scope === "quick") {
    const tool = oldScope.tool;
    if (tool === null) {
      invalid(`Quick scope for ${groupId} requires a tool owner.`);
    }
    if (quickChanges.length !== 1 || quickChanges[0]!.target.tool !== tool) {
      invalid(`Deleting quick group ${groupId} requires one ${tool} quick slot transition.`);
    }
    const quickChange = quickChanges[0]!;
    if (quickChange.op !== "put") {
      invalid(`Deleting quick group ${groupId} must clear or replace the quick slot.`);
    }
    const nextGroupId = putValueFor<"quick">(quickChange).groupId;
    if (nextGroupId === null) {
      if (newGroupIds.size > 0) {
        invalid("Unsupported combined group deletion: delete only the removed group.");
      }
    } else {
      if (newGroupIds.size !== 1 || !newGroupIds.has(nextGroupId)) {
        invalid(
          `Replacing quick group ${groupId} requires one complete new quick group transaction.`,
        );
      }
    }
  } else {
    if (quickChanges.length > 0 || newGroupIds.size > 0) {
      invalid(`Unsupported combined change with deletion of non-quick group ${groupId}.`);
    }
  }

  for (const change of view.changes.values()) {
    if ("groupId" in change.target) {
      const changedGroup = change.target.groupId;
      if (changedGroup === groupId) {
        continue;
      }
      if (!newGroupIds.has(changedGroup)) {
        invalid(
          `Unsupported combined change for group ${changedGroup} during deletion of ${groupId}.`,
        );
      }
      if (change.op !== "put" || change.expected !== "absent") {
        invalid(
          `Replacement quick group ${changedGroup} must be created from absent records only.`,
        );
      }
    }
  }
}
