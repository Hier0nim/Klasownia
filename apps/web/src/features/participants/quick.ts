import { ValidationError } from "../../storage/index.ts";
import type { ClassroomStore, ToolOwner } from "../../storage/index.ts";
import {
  defaultNewId,
  groupRemovalChanges,
  occupiedQuickGroup,
  parseGroupName,
  planNewGroup,
  quickPointerChange,
  quickScopeTransitionChanges,
  requiredGuardsForChanges,
  reviewGroup,
  reviewNewList,
  type GroupCreationResult,
  type GroupListReview,
  type GroupSnapshot,
  type ParticipantCreationOptions,
  type PreviewPlan,
  type QuickSlotSnapshot,
} from "./model.ts";

export interface QuickTransitionPreview extends PreviewPlan {
  readonly tool: ToolOwner;
  readonly oldList: GroupListReview;
  readonly newList: GroupListReview;
}

export interface PreserveUnderNamePreview extends QuickTransitionPreview {
  readonly name: string;
}

export type QuickReplacementPreview = QuickTransitionPreview;

interface OccupiedSlot {
  readonly group: GroupSnapshot;
  readonly tool: ToolOwner;
  readonly quickVersion: string;
}

function requireOccupiedQuickGroup(slot: QuickSlotSnapshot): OccupiedSlot {
  if (slot.group === null || slot.quick.value.groupId === null) {
    throw new ValidationError(`The ${slot.tool} quick slot is empty.`);
  }
  const group = slot.group;
  const occupied = occupiedQuickGroup(group);
  if (occupied.tool !== slot.tool || slot.quick.value.groupId !== group.groupId) {
    throw new ValidationError(
      `The ${slot.tool} quick slot no longer matches quick group ${group.groupId}.`,
    );
  }
  return {
    group,
    tool: occupied.tool,
    quickVersion: occupied.quick.version,
  };
}

function requireReplacementSlot(
  slot: QuickSlotSnapshot,
  displayNames: readonly string[],
): OccupiedSlot {
  const occupied = requireOccupiedQuickGroup(slot);
  if (displayNames.length === 0) {
    throw new ValidationError("A new quick list requires at least one name.");
  }
  return occupied;
}

function planQuickList(
  tool: ToolOwner,
  displayNames: readonly string[],
  options: ParticipantCreationOptions,
): ReturnType<typeof planNewGroup> {
  return planNewGroup({ scope: "quick", tool }, null, displayNames, options.newId ?? defaultNewId);
}

function previewCreateQuickList(
  slot: QuickSlotSnapshot,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
) {
  if (slot.quick.value.groupId !== null || slot.group !== null) {
    throw new ValidationError(`The ${slot.tool} quick slot is occupied.`);
  }
  if (displayNames.length === 0) {
    throw new ValidationError("A quick list requires at least one name.");
  }
  const plan = planQuickList(slot.tool, displayNames, options);
  const changes = [
    ...plan.changes,
    quickPointerChange(slot.tool, slot.quick.version, plan.groupId),
  ];
  return {
    fence: slot.fence,
    guards: [],
    changes,
    newList: reviewNewList(plan.groupId, plan.members),
  };
}

/** Plan the list and its pointer together so a tool can attach it in the same write. */
export function previewQuickList(slot: QuickSlotSnapshot, displayNames: readonly string[]) {
  return slot.group
    ? previewReplaceQuickList(slot, displayNames)
    : previewCreateQuickList(slot, displayNames);
}

export async function createQuickList(
  store: ClassroomStore,
  slot: QuickSlotSnapshot,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
): Promise<GroupCreationResult> {
  const { newList, ...plan } = previewCreateQuickList(slot, displayNames, options);
  const commit = await store.transact(plan);
  return {
    groupId: newList.groupId,
    participantIds: newList.members.map((member) => member.participantId),
    commit,
  };
}

export function previewPreserveUnderName(
  slot: QuickSlotSnapshot,
  name: string,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
): PreserveUnderNamePreview {
  const occupied = requireReplacementSlot(slot, displayNames);
  const nextName = parseGroupName(name);
  const plan = planQuickList(occupied.tool, displayNames, options);
  const changes = [
    ...quickScopeTransitionChanges(
      occupied.group,
      occupied.tool,
      occupied.quickVersion,
      { scope: "named", tool: occupied.tool },
      nextName,
      plan.groupId,
    ),
    ...plan.changes,
  ];
  return {
    tool: occupied.tool,
    oldList: reviewGroup(occupied.group),
    newList: reviewNewList(plan.groupId, plan.members),
    name: nextName,
    fence: occupied.group.fence,
    guards: requiredGuardsForChanges(occupied.group, changes),
    changes,
  };
}

export function previewReplaceQuickList(
  slot: QuickSlotSnapshot,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
): QuickReplacementPreview {
  const occupied = requireReplacementSlot(slot, displayNames);
  const plan = planQuickList(occupied.tool, displayNames, options);
  const changes = [
    ...groupRemovalChanges(occupied.group),
    quickPointerChange(occupied.tool, occupied.quickVersion, plan.groupId),
    ...plan.changes,
  ];
  return {
    tool: occupied.tool,
    oldList: reviewGroup(occupied.group),
    newList: reviewNewList(plan.groupId, plan.members),
    fence: occupied.group.fence,
    guards: requiredGuardsForChanges(occupied.group, changes),
    changes,
  };
}
