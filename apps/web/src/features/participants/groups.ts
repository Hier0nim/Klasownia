import { ValidationError } from "../../storage/index.ts";
import type {
  ClassroomStore,
  CommitResult,
  GroupScope,
  LifecycleState,
  RecordChange,
  ScopeRecord,
  ToolOwner,
} from "../../storage/index.ts";
import {
  defaultNewId,
  groupNameChanges,
  groupRemovalChanges,
  groupScopeAndNameChanges,
  lifecycleChanges,
  observeGroup,
  occupiedQuickGroup,
  parseGroupName,
  planNewGroup,
  quickPointerChange,
  quickScopeTransitionChanges,
  requiredGuardsForChanges,
  reviewGroup,
  transactGroupChanges,
  type GroupCreationResult,
  type GroupSnapshot,
  type ParticipantCreationOptions,
  type GroupListReview,
  type PreviewPlan,
} from "./model.ts";

export interface GroupDeletionPreview extends PreviewPlan, GroupListReview {
  readonly scope: GroupScope;
  readonly memberCount: number;
  readonly guestCount: number;
}

async function transitionLifecycle(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  next: LifecycleState,
): Promise<CommitResult> {
  if (snapshot.lifecycle.value.state === next) {
    throw new ValidationError(`Group ${snapshot.groupId} is already ${next}.`);
  }
  const changes = lifecycleChanges(snapshot, next);
  return await transactGroupChanges(store, snapshot, changes);
}

export async function archiveGroup(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
): Promise<CommitResult> {
  return await transitionLifecycle(store, snapshot, "archived");
}

export async function restoreGroup(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
): Promise<CommitResult> {
  return await transitionLifecycle(store, snapshot, "active");
}

async function createDirectGroup(
  store: ClassroomStore,
  scope: ScopeRecord,
  name: string,
  displayNames: readonly string[],
  options: ParticipantCreationOptions,
): Promise<GroupCreationResult> {
  const plan = planNewGroup(scope, name, displayNames, options.newId ?? defaultNewId);
  const commit = await store.transact({
    fence: store.fence,
    guards: [],
    changes: plan.changes,
  });
  return {
    groupId: plan.groupId,
    participantIds: plan.participantIds,
    commit,
  };
}

export async function createClassGroup(
  store: ClassroomStore,
  name: string,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
): Promise<GroupCreationResult> {
  return await createDirectGroup(
    store,
    { scope: "class", tool: null },
    parseGroupName(name),
    displayNames,
    options,
  );
}

export async function createNamedGroup(
  store: ClassroomStore,
  tool: ToolOwner,
  name: string,
  displayNames: readonly string[],
  options: ParticipantCreationOptions = {},
): Promise<GroupCreationResult> {
  return await createDirectGroup(
    store,
    { scope: "named", tool },
    parseGroupName(name),
    displayNames,
    options,
  );
}

export async function renameGroup(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  name: string,
): Promise<CommitResult> {
  if (snapshot.scope.value.scope === "quick") {
    throw new ValidationError(
      "Quick lists are named with nameQuickGroup, which releases the quick slot.",
    );
  }
  const changes = groupNameChanges(snapshot, parseGroupName(name));
  if (changes.length === 0) {
    throw new ValidationError(`Group ${snapshot.groupId} already has that name.`);
  }
  return await transactGroupChanges(store, snapshot, changes);
}

export async function previewDeleteGroup(
  store: ClassroomStore,
  groupId: string,
): Promise<GroupDeletionPreview> {
  const snapshot = await observeGroup(store, groupId);
  return deletionPlan(snapshot);
}

export function deletionPlan(snapshot: GroupSnapshot): GroupDeletionPreview {
  const review = reviewGroup(snapshot);
  const changes = [...groupRemovalChanges(snapshot)];
  if (snapshot.scope.value.scope === "quick") {
    const occupied = occupiedQuickGroup(snapshot);
    changes.push(quickPointerChange(occupied.tool, occupied.quick.version, null));
  }
  return {
    ...review,
    scope: snapshot.scope.value.scope,
    memberCount: review.members.length,
    guestCount: review.guests.length,
    fence: snapshot.fence,
    guards: requiredGuardsForChanges(snapshot, changes),
    changes,
  };
}

export async function nameQuickGroup(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  name: string,
): Promise<CommitResult> {
  return transactGroupChanges(store, snapshot, quickNameChanges(snapshot, name));
}

export function quickNameChanges(snapshot: GroupSnapshot, name: string) {
  const occupied = occupiedQuickGroup(snapshot);
  return quickScopeTransitionChanges(
    snapshot,
    occupied.tool,
    occupied.quick.version,
    { scope: "named", tool: occupied.tool },
    parseGroupName(name),
    null,
  );
}

export async function promoteGroup(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  name: string,
): Promise<CommitResult> {
  return await transactGroupChanges(store, snapshot, promotionChanges(snapshot, name));
}

export function promotionChanges(snapshot: GroupSnapshot, name: string) {
  if (snapshot.scope.value.scope === "class") {
    throw new ValidationError(`Group ${snapshot.groupId} is already a class.`);
  }
  const nextName = parseGroupName(name);
  let changes: readonly RecordChange[];
  if (snapshot.scope.value.scope === "quick") {
    const occupied = occupiedQuickGroup(snapshot);
    changes = quickScopeTransitionChanges(
      snapshot,
      occupied.tool,
      occupied.quick.version,
      { scope: "class", tool: null },
      nextName,
      null,
    );
  } else {
    changes = groupScopeAndNameChanges(snapshot, { scope: "class", tool: null }, nextName);
  }
  return changes;
}
