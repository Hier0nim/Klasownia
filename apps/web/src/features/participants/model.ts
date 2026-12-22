import { GROUP_RECORD_KINDS, ValidationError, TOOL_OWNERS } from "../../storage/index.ts";
import type {
  GroupSnapshot,
  QuickSlotSnapshot,
  ObservedValue,
  ClassroomStore,
  CommitResult,
  DivisionRecord,
  DrawRecord,
  GroupDirectoryEntry,
  GroupDirectoryStore,
  LifecycleState,
  ProfileRecord,
  QuickRecord,
  RecordChange,
  RecordGuard,
  RecordRef,
  RefOf,
  ScopeRecord,
  StoreFence,
  ToolOwner,
} from "../../storage/index.ts";
import {
  absentPut,
  buildRemoveChange,
  divisionRef,
  drawRef,
  initialDivisionValue,
  lifecycleRef,
  membershipRef,
  nameRef,
  orderRef,
  parseName,
  profileRef,
  quickRef,
  refKey,
  requiredReadRefs,
  scopeRef,
  sessionRef,
} from "../../classroom/records.ts";

export type { GroupSnapshot, QuickSlotSnapshot, ObservedValue };

export interface ParticipantView {
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
  readonly guest: boolean;
  readonly absent: boolean;
}

export interface ToolDirectory {
  readonly classes: readonly GroupDirectoryEntry[];
  readonly named: readonly GroupDirectoryEntry[];
  readonly quick: GroupDirectoryEntry | null;
  readonly archived: readonly GroupDirectoryEntry[];
}

export interface PreviewPlan {
  readonly fence: StoreFence;
  readonly guards: readonly RecordGuard[];
  readonly changes: readonly RecordChange[];
}

export async function commitPreview(
  store: Pick<ClassroomStore, "transact">,
  preview: PreviewPlan,
): Promise<CommitResult | null> {
  if (preview.changes.length === 0) {
    return null;
  }
  return await store.transact({
    fence: preview.fence,
    guards: preview.guards,
    changes: preview.changes,
  });
}

export async function transactGroupChanges(
  store: Pick<ClassroomStore, "transact">,
  snapshot: GroupSnapshot,
  changes: readonly RecordChange[],
): Promise<CommitResult> {
  return await store.transact({
    fence: snapshot.fence,
    guards: requiredGuardsForChanges(snapshot, changes),
    changes,
  });
}

export interface ParticipantCreationOptions {
  readonly newId?: () => string;
}

export interface GroupCreationResult {
  readonly groupId: string;
  readonly participantIds: readonly string[];
  readonly commit: CommitResult;
}

export interface NewGroupMember {
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
}

export interface GroupListReview {
  readonly groupId: string;
  readonly name: string | null;
  readonly members: readonly ParticipantView[];
  readonly guests: readonly ParticipantView[];
  readonly draw: DrawRecord;
  readonly division: DivisionRecord;
}

export interface OccupiedQuickGroup {
  readonly tool: ToolOwner;
  readonly quick: ObservedValue<QuickRecord>;
}

export function defaultNewId(): string {
  return crypto.randomUUID();
}

export function parseParticipantName(value: string): string {
  if (typeof value !== "string") {
    throw new ValidationError("A participant name must be text.");
  }
  return parseName(value.trim(), "displayName");
}

export function parseGroupName(value: string): string {
  if (typeof value !== "string") {
    throw new ValidationError("A group name must be text.");
  }
  return parseName(value.trim(), "name");
}

export function parsePastedNames(text: string): readonly string[] {
  if (typeof text !== "string") {
    throw new ValidationError("Pasted names must be text.");
  }
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      names.push(parseParticipantName(trimmed));
    }
  }
  return names;
}

function isToolOwner(value: unknown): value is ToolOwner {
  return typeof value === "string" && TOOL_OWNERS.includes(value as ToolOwner);
}

export function prepareNewGroupMembers(
  displayNames: readonly string[],
  newId: () => string,
): readonly NewGroupMember[] {
  return displayNames.map((rawName, index) => ({
    participantId: newId(),
    displayName: parseParticipantName(rawName),
    label: index + 1,
  }));
}

export function planNewGroup(
  scope: ScopeRecord,
  name: string | null,
  displayNames: readonly string[],
  newId: () => string,
): {
  readonly groupId: string;
  readonly members: readonly NewGroupMember[];
  readonly participantIds: readonly string[];
  readonly changes: readonly RecordChange[];
} {
  const groupId = newId();
  const members = prepareNewGroupMembers(displayNames, newId);
  const participantIds = members.map((member) => member.participantId);
  const changes: RecordChange[] = [
    {
      op: "put",
      target: scopeRef(groupId),
      expected: "absent",
      value: scope,
    },
    {
      op: "put",
      target: lifecycleRef(groupId),
      expected: "absent",
      value: { state: "active" },
    },
    {
      op: "put",
      target: nameRef(groupId),
      expected: "absent",
      value: { name },
    },
    {
      op: "put",
      target: membershipRef(groupId),
      expected: "absent",
      value: { participantIds },
    },
    {
      op: "put",
      target: orderRef(groupId),
      expected: "absent",
      value: { participantIds },
    },
    {
      op: "put",
      target: sessionRef(groupId),
      expected: "absent",
      value: { absentIds: [], guestIds: [] },
    },
    {
      op: "put",
      target: drawRef(groupId),
      expected: "absent",
      value: { status: "empty" },
    },
    {
      op: "put",
      target: divisionRef(groupId),
      expected: "absent",
      value: initialDivisionValue(),
    },
    ...members.map((member): RecordChange => ({
      op: "put",
      target: profileRef(groupId, member.participantId),
      expected: "absent",
      value: {
        displayName: member.displayName,
        label: member.label,
        guest: false,
      },
    })),
  ];
  return { groupId, members, participantIds, changes };
}

export function reviewGroup(snapshot: GroupSnapshot): GroupListReview {
  const participants = orderedParticipants(snapshot);
  return {
    groupId: snapshot.groupId,
    name: snapshot.name.value.name,
    members: participants.filter((participant) => !participant.guest),
    guests: participants.filter((participant) => participant.guest),
    draw: snapshot.draw.value,
    division: snapshot.division.value,
  };
}

export function reviewNewList(
  groupId: string,
  members: readonly NewGroupMember[],
): GroupListReview {
  return {
    groupId,
    name: null,
    members: members.map((member) => ({
      participantId: member.participantId,
      displayName: member.displayName,
      label: member.label,
      guest: false,
      absent: false,
    })),
    guests: [],
    draw: { status: "empty" },
    division: { status: "empty" },
  };
}

export function groupRemovalChanges(snapshot: GroupSnapshot): readonly RecordChange[] {
  const groupId = snapshot.groupId;
  const changes = GROUP_RECORD_KINDS.map((kind) =>
    buildRemoveChange({ kind, groupId }, snapshot[kind].version),
  );
  const participantIds = new Set<string>([
    ...snapshot.membership.value.participantIds,
    ...snapshot.session.value.guestIds,
  ]);
  for (const participantId of participantIds) {
    const profile = snapshot.profiles.get(participantId);
    if (!profile) {
      throw new ValidationError(
        `Missing profile for participant ${participantId} in group ${groupId}.`,
      );
    }
    changes.push(buildRemoveChange(profileRef(groupId, participantId), profile.version));
  }
  return changes;
}

export function lifecycleChanges(
  snapshot: GroupSnapshot,
  state: LifecycleState,
): readonly RecordChange[] {
  return [
    {
      op: "put",
      target: lifecycleRef(snapshot.groupId),
      expected: snapshot.lifecycle.version,
      value: { state },
    },
  ];
}

export function groupNameChanges(snapshot: GroupSnapshot, name: string): readonly RecordChange[] {
  if (snapshot.name.value.name === name) {
    return [];
  }
  return [
    {
      op: "put",
      target: nameRef(snapshot.groupId),
      expected: snapshot.name.version,
      value: { name },
    },
  ];
}

export function groupScopeAndNameChanges(
  snapshot: GroupSnapshot,
  scope: ScopeRecord,
  name: string,
): readonly RecordChange[] {
  return [
    {
      op: "put",
      target: scopeRef(snapshot.groupId),
      expected: snapshot.scope.version,
      value: scope,
    },
    ...groupNameChanges(snapshot, name),
  ];
}

export function quickPointerChange(
  tool: ToolOwner,
  expected: string,
  groupId: string | null,
): RecordChange {
  return {
    op: "put",
    target: quickRef(tool),
    expected,
    value: { groupId },
  };
}

export function quickScopeTransitionChanges(
  snapshot: GroupSnapshot,
  tool: ToolOwner,
  quickVersion: string,
  scope: ScopeRecord,
  name: string,
  nextGroupId: string | null,
): readonly RecordChange[] {
  return [
    ...groupScopeAndNameChanges(snapshot, scope, name),
    quickPointerChange(tool, quickVersion, nextGroupId),
  ];
}

export function occupiedQuickGroup(snapshot: GroupSnapshot): OccupiedQuickGroup {
  const tool = snapshot.scope.value.tool;
  if (snapshot.scope.value.scope !== "quick" || !isToolOwner(tool)) {
    throw new ValidationError(`Group ${snapshot.groupId} is not a quick list.`);
  }
  const quick = snapshot.quick;
  if (!quick || quick.tool !== tool || quick.value.groupId !== snapshot.groupId) {
    throw new ValidationError(
      `Quick slot ${tool} does not point to quick group ${snapshot.groupId}.`,
    );
  }
  return { tool, quick };
}

export function sameSequence(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function observeGroup(store: ClassroomStore, groupId: string): Promise<GroupSnapshot> {
  return store.readGroup(groupId);
}

export function observeQuickSlot(
  store: ClassroomStore,
  tool: ToolOwner,
): Promise<QuickSlotSnapshot> {
  return store.readQuickSlot(tool);
}

export function filterDirectoryForTool(
  entries: readonly GroupDirectoryEntry[],
  tool: ToolOwner,
): ToolDirectory {
  const classes: GroupDirectoryEntry[] = [];
  const named: GroupDirectoryEntry[] = [];
  const archived: GroupDirectoryEntry[] = [];
  let quick: GroupDirectoryEntry | null = null;
  for (const entry of entries) {
    if (entry.scope === "class") {
      (entry.state === "active" ? classes : archived).push(entry);
      continue;
    }
    if (entry.tool !== tool) {
      continue;
    }
    if (entry.scope === "quick") {
      if (entry.state === "active") {
        quick ??= entry;
      } else {
        archived.push(entry);
      }
      continue;
    }
    (entry.state === "active" ? named : archived).push(entry);
  }
  return { classes, named, quick, archived };
}

export async function discoverToolGroups(
  store: Pick<GroupDirectoryStore, "listDirectory">,
  tool: ToolOwner,
): Promise<ToolDirectory> {
  return filterDirectoryForTool(await store.listDirectory(), tool);
}

function requireProfile(
  snapshot: GroupSnapshot,
  participantId: string,
): ObservedValue<ProfileRecord> {
  const profile = snapshot.profiles.get(participantId);
  if (!profile) {
    throw new ValidationError(
      `Participant ${participantId} is not live in group ${snapshot.groupId}.`,
    );
  }
  return profile;
}

export function orderedMembers(snapshot: GroupSnapshot): readonly ParticipantView[] {
  const absent = new Set(snapshot.session.value.absentIds);
  return snapshot.order.value.participantIds.map((participantId) => {
    const profile = requireProfile(snapshot, participantId).value;
    return {
      participantId,
      displayName: profile.displayName,
      label: profile.label,
      guest: false,
      absent: absent.has(participantId),
    };
  });
}

export function orderedParticipants(snapshot: GroupSnapshot): readonly ParticipantView[] {
  const guests = snapshot.session.value.guestIds.map((participantId): ParticipantView => {
    const profile = requireProfile(snapshot, participantId).value;
    return {
      participantId,
      displayName: profile.displayName,
      label: profile.label,
      guest: true,
      absent: false,
    };
  });
  return [...orderedMembers(snapshot), ...guests];
}

export function eligibleOrderedParticipants(snapshot: GroupSnapshot): readonly ParticipantView[] {
  return orderedParticipants(snapshot).filter((participant) => !participant.absent);
}

export function matchesParticipant(
  participant: Pick<ParticipantView, "displayName">,
  query: string,
): boolean {
  const needle = query.trim().toLocaleLowerCase();
  return needle.length === 0 || participant.displayName.toLocaleLowerCase().includes(needle);
}

export function maxProfileLabel(
  profiles: ReadonlyMap<string, ObservedValue<ProfileRecord>>,
): number {
  let max = 0;
  for (const profile of profiles.values()) {
    if (profile.value.label > max) {
      max = profile.value.label;
    }
  }
  return max;
}

export function updateDrawForRemovedProfiles(
  draw: DrawRecord,
  removedProfiles: ReadonlyMap<string, ProfileRecord>,
): DrawRecord | null {
  if (draw.status !== "realized" || removedProfiles.size === 0) {
    return null;
  }
  const references = new Set(draw.queue);
  if (draw.winnerId !== null) {
    references.add(draw.winnerId);
  }
  const captures = [...(draw.captured ?? [])];
  const capturedIds = new Set(captures.map((entry) => entry.participantId));
  let changed = false;
  for (const [participantId, profile] of removedProfiles) {
    if (!references.has(participantId) || capturedIds.has(participantId)) {
      continue;
    }
    captures.push({
      participantId,
      displayName: profile.displayName,
      label: profile.label,
    });
    capturedIds.add(participantId);
    changed = true;
  }
  if (!changed) {
    return null;
  }
  return {
    ...draw,
    captured: captures,
  };
}

export function updateDivisionForRemovedProfiles(
  division: DivisionRecord,
  removedProfiles: ReadonlyMap<string, ProfileRecord>,
): DivisionRecord | null {
  if (division.status !== "realized" || removedProfiles.size === 0) {
    return null;
  }
  const assigned = new Set(division.teams.flatMap((team) => team.participantIds));
  const captures = [...(division.captured ?? [])];
  const capturedIds = new Set(captures.map((entry) => entry.participantId));
  let changed = false;
  for (const [participantId, profile] of removedProfiles) {
    if (!assigned.has(participantId) || capturedIds.has(participantId)) {
      continue;
    }
    captures.push({ participantId, ...profile });
    capturedIds.add(participantId);
    changed = true;
  }
  const pins = division.pins.filter((participantId) => !removedProfiles.has(participantId));
  if (pins.length !== division.pins.length) {
    changed = true;
  }
  if (!changed) {
    return null;
  }
  return {
    ...division,
    pins,
    ...(captures.length > 0 ? { captured: captures } : {}),
  };
}

export function requiredGuardsForChanges(
  snapshot: GroupSnapshot,
  changes: readonly RecordChange[],
  reviewedRoster = false,
): readonly RecordGuard[] {
  const changeKeys = new Set(changes.map((change) => refKey(change.target)));
  const needed = new Set<string>();
  const add = (ref: RecordRef): void => {
    const key = refKey(ref);
    if (!changeKeys.has(key)) {
      needed.add(key);
    }
  };
  if (reviewedRoster) {
    for (const { target } of snapshot.guards) {
      if (target.kind !== "draw" && target.kind !== "division") add(target);
    }
  }
  for (const change of changes) {
    for (const dependency of requiredReadRefs(change.target)) {
      add(dependency);
    }
    const target = change.target;
    if (target.kind === "session") {
      // Attendance also depends on outcomes that did not need adjusting when reviewed.
      add(drawRef(target.groupId));
      add(divisionRef(target.groupId));
    }
    if (target.kind === "membership") {
      add(orderRef(target.groupId));
      add(sessionRef(target.groupId));
    }
    if (target.kind === "profile") {
      if (change.op === "remove") {
        add(sessionRef(target.groupId));
        add(drawRef(target.groupId));
        add(divisionRef(target.groupId));
      } else {
        const next = (
          change as Extract<RecordChange, { readonly op: "put"; readonly target: RefOf<"profile"> }>
        ).value;
        const before =
          target.groupId === snapshot.groupId
            ? snapshot.profiles.get(target.participantId)?.value
            : undefined;
        if (
          absentPut(change) ||
          next.guest ||
          before?.guest === true ||
          (before !== undefined && before.guest !== next.guest)
        ) {
          add(sessionRef(target.groupId));
        }
      }
    }
  }
  const guardsByKey = new Map(snapshot.guards.map((guard) => [refKey(guard.target), guard]));
  const guards: RecordGuard[] = [];
  for (const key of needed) {
    const guard = guardsByKey.get(key);
    if (!guard) {
      throw new ValidationError(
        `Missing observed version for required guard ${key} in group ${snapshot.groupId}.`,
      );
    }
    guards.push(guard);
  }
  return guards;
}
