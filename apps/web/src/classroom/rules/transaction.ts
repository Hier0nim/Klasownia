import { drawReferences, validateDivision, validateDraw, validateArrangement } from "./outcomes.ts";
import { validateGroupDeletion, groupCoreRefs, scopeOwner } from "./groups.ts";
import { ValidationError } from "../../storage/errors.ts";
import { validateQuickLinks } from "./quick-lists.ts";
import { TOOL_OWNERS, type ToolOwner } from "../../storage/types.ts";
import type {
  RecordChange,
  RecordKind,
  RecordRef,
  RefOf,
  StoredRecordFor,
} from "../../storage/types.ts";
import {
  absentPut,
  divisionRef,
  drawRef,
  lifecycleRef,
  membershipRef,
  nameRef,
  orderRef,
  parseRecordValueForTarget,
  profileRef,
  putValueFor,
  refKey,
  requiredReadRefs,
  scopeRef,
  sessionRef,
} from "../records.ts";

export { TOOL_OWNERS, type ToolOwner };

/** Raw record values keyed by `refKey`; absent targets are present with `undefined`. */
export type ObservedValues = ReadonlyMap<string, unknown>;

export interface ProfileLabelEntry {
  readonly participantId: string;
  readonly label: number;
}

/** Existing immutable profile labels for groups that add profiles in a transaction. */
export type GroupProfileLabels = ReadonlyMap<string, readonly ProfileLabelEntry[]>;

type ChangeFor<K extends RecordKind> = Extract<RecordChange, { readonly target: RefOf<K> }>;
export type PutFor<K extends RecordKind> = Extract<ChangeFor<K>, { readonly op: "put" }>;

interface Roster {
  readonly ids: readonly string[];
  readonly set: ReadonlySet<string>;
}

interface Attendance {
  readonly guestIds: readonly string[];
  readonly absent: ReadonlySet<string>;
  readonly guests: ReadonlySet<string>;
}

interface GroupValidation {
  membership?: Roster;
  order?: Roster;
  session?: Attendance;
}

function invalid(message: string): never {
  throw new ValidationError(message);
}

function sameIds(left: Roster, right: Roster): boolean {
  return left.ids.length === right.ids.length && left.ids.every((id) => right.set.has(id));
}

/** Domain rules may only inspect rows covered by this transaction's guards. */
export type TransactionView = Pick<
  DomainValidator,
  "finalSession" | "finalMembership" | "guarded" | "changes" | "current" | "final" | "requireFinal"
>;

class DomainValidator {
  readonly changes: ReadonlyMap<string, RecordChange>;
  private readonly observed: ObservedValues;
  private readonly existingProfileLabels: GroupProfileLabels;
  private readonly parsed = new Map<string, unknown>();
  private readonly groups = new Map<string, GroupValidation>();
  private readonly addedProfileLabels = new Map<string, Map<number, string>>();

  constructor(
    changes: readonly RecordChange[],
    observed: ObservedValues,
    existingProfileLabels: GroupProfileLabels = new Map(),
  ) {
    this.changes = new Map(changes.map((change) => [refKey(change.target), change]));
    this.observed = observed;
    this.existingProfileLabels = existingProfileLabels;
  }

  run(): void {
    validateGroupDeletion(this);
    const groupLifecycle = new Map<string, boolean>();
    for (const change of this.changes.values()) {
      if ("groupId" in change.target) {
        const groupId = change.target.groupId;
        groupLifecycle.set(
          groupId,
          (groupLifecycle.get(groupId) ?? false) || change.target.kind !== "lifecycle",
        );
      }
      this.validateChange(change);
    }
    this.validateAddedProfileLabels();
    for (const [groupId, needsActive] of groupLifecycle) {
      this.validateGroup(groupId, needsActive);
    }
    validateQuickLinks(this);
    this.validateFinalGraph();
  }

  guarded(ref: RecordRef): boolean {
    return this.observed.has(refKey(ref));
  }

  private requireGuarded(ref: RecordRef, description: string): void {
    if (!this.guarded(ref)) {
      invalid(`Missing mandatory read guard(s): ${refKey(ref)} required for ${description}.`);
    }
  }

  private observedValue<K extends RecordKind>(
    ref: RefOf<K>,
    key: string,
  ): StoredRecordFor<K>["value"] | undefined {
    if (!this.parsed.has(key)) {
      const raw = this.observed.get(key);
      this.parsed.set(
        key,
        raw === undefined ? undefined : parseRecordValueForTarget(ref, raw, key),
      );
    }
    return this.parsed.get(key) as StoredRecordFor<K>["value"] | undefined;
  }

  current<K extends RecordKind>(
    ref: RefOf<K>,
    description: string,
  ): StoredRecordFor<K>["value"] | undefined {
    const key = refKey(ref);
    this.requireGuarded(ref, description);
    return this.observedValue(ref, key);
  }

  final<K extends RecordKind>(
    ref: RefOf<K>,
    description: string,
  ): StoredRecordFor<K>["value"] | undefined {
    const key = refKey(ref);
    this.requireGuarded(ref, description);
    const change = this.changes.get(key);
    if (change) {
      return change.op === "put" ? putValueFor<K>(change) : undefined;
    }
    return this.observedValue(ref, key);
  }

  requireFinal<K extends RecordKind>(
    ref: RefOf<K>,
    description: string,
  ): StoredRecordFor<K>["value"] {
    const value = this.final(ref, description);
    if (value === undefined) {
      invalid(`Domain validation requires a live ${description} (${refKey(ref)}).`);
    }
    return value;
  }

  private group(groupId: string): GroupValidation {
    let entry = this.groups.get(groupId);
    if (!entry) {
      entry = {};
      this.groups.set(groupId, entry);
    }
    return entry;
  }

  finalMembership(groupId: string, description: string): Roster {
    const entry = this.group(groupId);
    if (!entry.membership) {
      const ids = this.final(membershipRef(groupId), description)?.participantIds ?? [];
      entry.membership = { ids, set: new Set(ids) };
    }
    return entry.membership;
  }

  private finalOrder(groupId: string, description: string): Roster {
    const entry = this.group(groupId);
    if (!entry.order) {
      const value = this.final(orderRef(groupId), description);
      if (!value) {
        invalid(
          `Domain validation requires a live exact roster order for ${groupId} (${description}).`,
        );
      }
      entry.order = { ids: value.participantIds, set: new Set(value.participantIds) };
    }
    return entry.order;
  }

  finalSession(groupId: string, description: string): Attendance {
    const entry = this.group(groupId);
    if (!entry.session) {
      const value = this.final(sessionRef(groupId), description) ?? {
        absentIds: [],
        guestIds: [],
      };
      entry.session = {
        guestIds: value.guestIds,
        absent: new Set(value.absentIds),
        guests: new Set(value.guestIds),
      };
    }
    return entry.session;
  }

  private requireMatchingRosterOrder(
    groupId: string,
    description: string,
    message = `Exact roster order for ${groupId} must list exactly the membership IDs.`,
  ): Roster {
    const membership = this.finalMembership(groupId, description);
    const order = this.finalOrder(groupId, description);
    if (!sameIds(membership, order)) {
      invalid(message);
    }
    return membership;
  }

  private validateChange(change: RecordChange): void {
    if (change.target.kind === "profile") {
      this.validateProfile(change as ChangeFor<"profile">);
      return;
    }
    if (change.op === "remove") return;
    switch (change.target.kind) {
      case "scope":
        return this.validateScope(change as PutFor<"scope">);
      case "lifecycle":
        return this.validateLifecycle(change as PutFor<"lifecycle">);
      case "name":
        return this.validateName(change as PutFor<"name">);
      case "membership":
        return this.validateMembership(change as PutFor<"membership">);
      case "order":
        return this.validateOrder(change as PutFor<"order">);
      case "session":
        return this.validateSession(change as PutFor<"session">);
      case "quick":
        return; // Checked with the corresponding scopes in validateQuickLinks.
      case "draw":
        return validateDraw(this, change as PutFor<"draw">);
      case "division":
        return validateDivision(this, change as PutFor<"division">);
      case "arrangement":
        return validateArrangement(this, change as PutFor<"arrangement">);
      case "game":
        return this.validateGame(change as PutFor<"game">);
      case "cabinet":
        return;
      case "play":
      case "schedule":
      case "occupancy":
      case "score":
        return invalid(
          `Tournament ${change.target.kind} records are snapshot-only and cannot be changed in a transaction.`,
        );
      case "timer":
        if (change.expected === "absent")
          invalid("The workspace timer slot is initialized only by storage opening.");
        return;
    }
  }

  private validateGame(change: PutFor<"game">) {
    const previous = this.current<"game">(change.target, "game edit")?.data;
    if (!previous || previous.stage === "setup") return;
    const next = change.value.data;
    if (previous.stage === "finished") {
      if (JSON.stringify(previous) !== JSON.stringify(next)) invalid("Finished game changed.");
      return;
    }
    const counts = new Map<string, number>();
    for (const { teamId } of previous.teams)
      if (teamId) counts.set(teamId, (counts.get(teamId) ?? 0) + 1);
    if (
      next.stage === "setup" ||
      previous.teams.length !== next.teams.length ||
      // Older backups may lack unique IDs. Only an unchanged team identifies its slot then.
      previous.teams.some((team, i) =>
        team.teamId && counts.get(team.teamId) === 1
          ? team.teamId !== next.teams[i].teamId
          : JSON.stringify(team) !== JSON.stringify(next.teams[i]),
      ) ||
      previous.matches.length !== next.matches.length
    )
      invalid("Game schedule changed.");
    previous.matches.forEach((before, index) => {
      const after = next.matches[index];
      if (
        before.a !== after.a ||
        before.b !== after.b ||
        before.slot !== after.slot ||
        ((before.started || before.done) && before.court !== after.court) ||
        (before.started && !after.started) ||
        (before.done &&
          (!after.done ||
            before.started !== after.started ||
            JSON.stringify(before.clock) !== JSON.stringify(after.clock) ||
            (before.teams && JSON.stringify(before.teams) !== JSON.stringify(after.teams))))
      )
        invalid("Game fixture changed.");
    });
  }

  private validateGroup(groupId: string, requiresActiveLifecycle: boolean): void {
    const coreRefs = groupCoreRefs(groupId);
    const refs = [scopeRef(groupId), ...coreRefs];
    const changeOf = (ref: RecordRef) => this.changes.get(refKey(ref));
    if (absentPut(changeOf(scopeRef(groupId)))) {
      for (const ref of coreRefs) {
        const change = changeOf(ref);
        if (!absentPut(change)) {
          invalid(`Group initialization for ${groupId} must explicitly create its ${ref.kind}.`);
        }
        if (ref.kind === "draw" && putValueFor<"draw">(change).status !== "empty") {
          invalid(`Group initialization for ${groupId} must create a tokenized empty draw slot.`);
        }
        if (ref.kind === "division" && putValueFor<"division">(change).status !== "empty") {
          invalid(
            `Group initialization for ${groupId} must create a tokenized empty division slot.`,
          );
        }
      }
    } else {
      for (const ref of coreRefs) {
        if (absentPut(changeOf(ref))) {
          invalid(
            `Late ${ref.kind} initialization for ${groupId} requires complete group initialization in one transaction.`,
          );
        }
      }
    }
    if (refs.some((ref) => changeOf(ref)?.op === "remove")) {
      for (const ref of refs) {
        if (changeOf(ref)?.op !== "remove") {
          invalid(
            `Removing ${ref.kind} for ${groupId} is allowed only during complete group deletion to avoid orphan records.`,
          );
        }
      }
      return;
    }
    if (this.guarded(membershipRef(groupId)) && this.guarded(sessionRef(groupId))) {
      const membership = this.finalMembership(groupId, `group validation for ${groupId}`);
      const session = this.finalSession(groupId, `group validation for ${groupId}`);
      for (const absentId of session.absent) {
        if (!membership.set.has(absentId)) {
          invalid(`Absence ${absentId} for ${groupId} is outside the final membership.`);
        }
      }
      for (const guestId of session.guestIds) {
        if (membership.set.has(guestId)) {
          invalid(`Guest ${guestId} for ${groupId} is also listed as a member.`);
        }
      }
    }
    if (this.guarded(orderRef(groupId)) && this.guarded(membershipRef(groupId))) {
      this.requireMatchingRosterOrder(groupId, `order consistency for ${groupId}`);
    }
    if (this.guarded(scopeRef(groupId)) && this.guarded(nameRef(groupId))) {
      const scope = scopeOwner(
        this.requireFinal(scopeRef(groupId), `scope for ${groupId}`),
        `scope for ${groupId}`,
      );
      const name = this.requireFinal(nameRef(groupId), `name for ${groupId}`).name;
      if (
        (scope.scope === "quick" && name !== null) ||
        (scope.scope !== "quick" && name === null)
      ) {
        invalid(`Group name for ${groupId} is incompatible with its ${scope.scope} scope.`);
      }
    }
    if (requiresActiveLifecycle) {
      const lifecycle = this.final(lifecycleRef(groupId), `group work for ${groupId}`);
      if (!lifecycle || lifecycle.state !== "active") {
        invalid(`Group work for ${groupId} requires an active group lifecycle.`);
      }
    }
  }

  private validateScope(change: PutFor<"scope">): void {
    const groupId = change.target.groupId;
    const newScope = scopeOwner(putValueFor<"scope">(change), "scope change");
    if (change.expected === "absent") {
      return;
    }
    const oldRecord = this.current(scopeRef(groupId), `scope change for ${groupId}`);
    if (!oldRecord) {
      invalid(`Scope upgrade for ${groupId} requires an existing scope.`);
    }
    const oldScope = scopeOwner(oldRecord, `existing scope for ${groupId}`);
    if (oldScope.scope === "quick") {
      if (newScope.scope === "quick") {
        invalid(
          `Quick scope for ${groupId} cannot be rewritten; name, promote or replace the list explicitly.`,
        );
      }
      if (newScope.scope === "named" && newScope.tool !== oldScope.tool) {
        invalid(
          `Existing list owner for ${groupId} is immutable; naming must preserve tool ${oldScope.tool}.`,
        );
      }
      const nameChange = this.changes.get(refKey(nameRef(groupId)));
      if (!nameChange || nameChange.op !== "put" || putValueFor<"name">(nameChange).name === null) {
        invalid(
          `Leaving quick scope for ${groupId} requires a named group in the same transaction.`,
        );
      }
    } else if (oldScope.scope === "class") {
      if (newScope.scope !== "class") {
        invalid(`Class scope for ${groupId} cannot be demoted to a list scope.`);
      }
    } else if (newScope.scope === "quick") {
      invalid(`Named list ${groupId} cannot become a quick list.`);
    } else if (newScope.scope === "named" && newScope.tool !== oldScope.tool) {
      invalid(
        `Existing list owner for ${groupId} is immutable; naming must preserve tool ${oldScope.tool}.`,
      );
    }
    for (const candidate of this.changes.values()) {
      if ("groupId" in candidate.target && candidate.target.groupId === groupId) {
        if (
          newScope.scope === "class" &&
          oldScope.scope !== "class" &&
          this.promotionEdit(groupId, candidate)
        )
          continue;
        if (candidate.target.kind !== "scope" && candidate.target.kind !== "name") {
          invalid(
            `Scope change for ${groupId} cannot be combined with ${candidate.target.kind} changes.`,
          );
        }
      }
    }
  }

  /** Promotion may correct members. Only their removal can require session or result cleanup. */
  private promotionEdit(groupId: string, change: RecordChange): boolean {
    const target = change.target;
    const removed = (id: string) =>
      this.changes.get(refKey(profileRef(groupId, id)))?.op === "remove";
    switch (target.kind) {
      case "membership":
      case "order":
        return true;
      case "profile": {
        const profile =
          change.op === "put"
            ? putValueFor<"profile">(change as PutFor<"profile">)
            : this.current(target, "removed member");
        return !!profile && !profile.guest;
      }
      case "session": {
        const before = this.current(target, "promotion");
        const after = this.final(target, "promotion");
        if (!before || !after || !before.absentIds.some(removed)) return false;
        const remaining = before.absentIds.filter((id) => !removed(id));
        return (
          remaining.length === after.absentIds.length &&
          remaining.every((id, i) => after.absentIds[i] === id) &&
          before.guestIds.length === after.guestIds.length &&
          before.guestIds.every((id, i) => after.guestIds[i] === id)
        );
      }
      // Profile removal validation verifies unchanged results, pins and accurate captures.
      case "draw": {
        const draw = this.current(target, "promotion");
        return draw?.status === "realized" && [...drawReferences(draw)].some(removed);
      }
      case "division": {
        const division = this.current(target, "promotion");
        return (
          division?.status === "realized" &&
          division.teams.some((team) => team.participantIds.some(removed))
        );
      }
      default:
        return false;
    }
  }

  private validateLifecycle(change: PutFor<"lifecycle">): void {
    const groupId = change.target.groupId;
    const next = putValueFor<"lifecycle">(change).state;
    if (next !== "archived") {
      return;
    }
    const scope = scopeOwner(
      this.requireFinal(scopeRef(groupId), `lifecycle archive for ${groupId}`),
      `lifecycle archive for ${groupId}`,
    );
    if (scope.scope === "quick") {
      invalid(`Quick list ${groupId} cannot be archived.`);
    }
  }

  private validateName(change: PutFor<"name">): void {
    const groupId = change.target.groupId;
    const name = putValueFor<"name">(change).name;
    const scope = scopeOwner(
      this.requireFinal(scopeRef(groupId), `name for ${groupId}`),
      `name for ${groupId}`,
    );
    if (scope.scope === "quick") {
      if (name !== null) {
        invalid(`Quick list ${groupId} must stay unnamed until named or promoted.`);
      }
    } else if (name === null) {
      invalid(`${scope.scope} group ${groupId} requires a non-empty name.`);
    }
  }

  private requireAddedProfile(
    groupId: string,
    participantId: string,
    guest: boolean,
    role: "member" | "guest",
  ): void {
    const change = this.changes.get(refKey(profileRef(groupId, participantId)));
    if (!change || change.op !== "put") {
      invalid(
        `Added ${role} ${participantId} for ${groupId} requires an explicit ${guest ? "guest " : ""}profile change.`,
      );
    }
    if (putValueFor<"profile">(change).guest !== guest) {
      invalid(
        `Added ${role} ${participantId} for ${groupId} requires a ${guest ? "guest profile" : "non-guest profile"}.`,
      );
    }
  }

  private requireRemovedProfileChange(
    groupId: string,
    participantId: string,
    role: "member" | "guest",
  ): void {
    if (!this.changes.has(refKey(profileRef(groupId, participantId)))) {
      invalid(
        `Removed ${role} ${participantId} for ${groupId} requires an explicit profile change.`,
      );
    }
  }

  private validateMembership(change: PutFor<"membership">): void {
    const groupId = change.target.groupId;
    const description = `membership change for ${groupId}`;
    const oldIds = this.current(change.target, description)?.participantIds ?? [];
    const membership = this.requireMatchingRosterOrder(
      groupId,
      description,
      `Membership change for ${groupId} must update exact roster order to the same IDs.`,
    );
    this.requireGuarded(sessionRef(groupId), description);
    const oldSet = new Set(oldIds);
    for (const addedId of membership.ids) {
      if (!oldSet.has(addedId)) {
        this.requireAddedProfile(groupId, addedId, false, "member");
      }
    }
    const removedIds = oldIds.filter((id) => !membership.set.has(id));
    if (removedIds.length === 0) {
      return;
    }
    const session = this.finalSession(groupId, description);
    for (const removedId of removedIds) {
      this.requireRemovedProfileChange(groupId, removedId, "member");
      const profile = this.final(profileRef(groupId, removedId), description);
      if (profile && profile.guest !== true) {
        invalid(
          `Removed member ${removedId} for ${groupId} must delete its profile or convert it to a guest.`,
        );
      }
      if (profile && !session.guests.has(removedId)) {
        invalid(
          `Removed member ${removedId} for ${groupId} converted to a guest must be in session guestIds.`,
        );
      }
    }
  }

  private validateOrder(change: PutFor<"order">): void {
    const groupId = change.target.groupId;
    const description = `exact roster order for ${groupId}`;
    this.requireMatchingRosterOrder(groupId, description);
  }

  private validateSession(change: PutFor<"session">): void {
    const groupId = change.target.groupId;
    const description = `session change for ${groupId}`;
    const oldValue = this.current(change.target, description) ?? {
      absentIds: [],
      guestIds: [],
    };
    const session = this.finalSession(groupId, description);
    const oldGuests = new Set(oldValue.guestIds);
    for (const addedGuestId of session.guestIds) {
      if (!oldGuests.has(addedGuestId)) {
        this.requireAddedProfile(groupId, addedGuestId, true, "guest");
      }
    }
    const removedGuests = oldValue.guestIds.filter((id) => !session.guests.has(id));
    if (removedGuests.length === 0) {
      return;
    }
    const membership = this.finalMembership(groupId, description);
    for (const removedGuestId of removedGuests) {
      this.requireRemovedProfileChange(groupId, removedGuestId, "guest");
      const profile = this.final(profileRef(groupId, removedGuestId), description);
      if (profile && (profile.guest !== false || !membership.set.has(removedGuestId))) {
        invalid(
          `Removed guest ${removedGuestId} for ${groupId} must delete its profile or promote it to a member.`,
        );
      }
    }
  }

  private validateAddedProfileLabels(): void {
    for (const [groupId, additions] of this.addedProfileLabels) {
      const used = new Set<number>(
        (this.existingProfileLabels.get(groupId) ?? []).map((entry) => entry.label),
      );
      for (const [label, participantId] of additions) {
        if (used.has(label)) {
          invalid(
            `Profile label ${label} for ${participantId} in ${groupId} must be unique within the group.`,
          );
        }
        used.add(label);
      }
    }
  }

  private validateProfileRemoval(
    groupId: string,
    participantId: string,
    before: NonNullable<StoredRecordFor<"profile">["value"]>,
  ): void {
    const description = `profile removal for ${participantId} in ${groupId}`;
    const target = drawRef(groupId);
    this.requireGuarded(target, description);
    const oldDraw = this.current(target, description);
    if (!oldDraw) {
      invalid(`Profile removal for ${participantId} in ${groupId} requires a live draw slot.`);
    }
    const finalDraw = this.final(target, description);
    if (finalDraw === undefined) {
      if (this.changes.get(refKey(target))?.op === "remove") {
        return;
      }
      invalid(`Profile removal for ${participantId} in ${groupId} cannot delete its draw slot.`);
    }
    if (oldDraw.status !== "realized" || !drawReferences(oldDraw).has(participantId)) {
      return;
    }
    // Removing a guest can also change attendance. Keep the order of every remaining turn.
    const absent = before.guest ? this.finalSession(groupId, description).absent : undefined;
    const waiting = oldDraw.queue.filter((id) => !absent?.has(id));
    if (
      finalDraw.status !== "realized" ||
      finalDraw.winnerId !==
        (oldDraw.winnerId && absent?.has(oldDraw.winnerId) ? null : oldDraw.winnerId) ||
      (!before.guest && finalDraw.queue.length !== waiting.length) ||
      waiting.some((id, index) => id !== finalDraw.queue[index]) ||
      finalDraw.noRepeat !== oldDraw.noRepeat ||
      finalDraw.drawnIds?.length !== oldDraw.drawnIds?.length ||
      finalDraw.drawnIds?.some((id, index) => id !== oldDraw.drawnIds?.[index])
    ) {
      invalid(
        `Removing draw-referenced profile ${participantId} in ${groupId} must preserve the realized draw outcome.`,
      );
    }
    const captured = finalDraw.captured?.find((entry) => entry.participantId === participantId);
    if (!captured) {
      invalid(
        `Removing draw-referenced profile ${participantId} in ${groupId} requires captured display info.`,
      );
    }
    if (captured.displayName !== before.displayName || captured.label !== before.label) {
      invalid(
        `Captured display info for removed profile ${participantId} in ${groupId} must match the current profile.`,
      );
    }
  }

  private validateDivisionProfileRemoval(
    groupId: string,
    participantId: string,
    before: NonNullable<StoredRecordFor<"profile">["value"]>,
  ): void {
    const description = `division profile removal for ${participantId} in ${groupId}`;
    const target = divisionRef(groupId);
    this.requireGuarded(target, description);
    const oldDivision = this.current(target, description);
    if (!oldDivision) {
      invalid(`Profile removal for ${participantId} in ${groupId} requires a live division slot.`);
    }
    const finalDivision = this.final(target, description);
    if (finalDivision === undefined) {
      if (this.changes.get(refKey(target))?.op === "remove") {
        return;
      }
      invalid(
        `Profile removal for ${participantId} in ${groupId} cannot delete its division slot.`,
      );
    }
    if (oldDivision.status !== "realized") {
      return;
    }
    const referenced = oldDivision.teams.some((team) =>
      team.participantIds.includes(participantId),
    );
    if (!referenced) {
      return;
    }
    if (finalDivision.status !== "realized") {
      invalid(
        `Removing division-referenced profile ${participantId} in ${groupId} must preserve the realized division.`,
      );
    }
    // Editing a Składy list immediately refreshes its lineup. Class edits retain the snapshot.
    const refresh =
      !before.guest &&
      !finalDivision.teams.some((team) => team.participantIds.includes(participantId)) &&
      this.requireFinal(scopeRef(groupId), description).tool === "sklady";
    const retained = (id: string) => {
      if (before.guest) return !this.finalSession(groupId, description).absent.has(id);
      if (!refresh) return true;
      const attendance = this.finalSession(groupId, description);
      return (
        !attendance.absent.has(id) &&
        (attendance.guests.has(id) || this.finalMembership(groupId, description).set.has(id))
      );
    };
    if (
      finalDivision.mode !== oldDivision.mode ||
      (!refresh && !before.guest && finalDivision.value !== oldDivision.value) ||
      finalDivision.teams.length !== oldDivision.teams.length ||
      finalDivision.teams.some((team, index) => {
        const old = oldDivision.teams[index]!;
        const kept = old.participantIds.filter(retained);
        return (
          team.teamId !== old.teamId ||
          (!refresh && !before.guest && team.participantIds.length !== kept.length) ||
          kept.some((id, slot) => id !== team.participantIds[slot])
        );
      })
    ) {
      invalid(
        `Removing division-referenced profile ${participantId} in ${groupId} must preserve teams and slots.`,
      );
    }
    const expectedPins = oldDivision.pins.filter(
      (id) => retained(id) && this.changes.get(refKey(profileRef(groupId, id)))?.op !== "remove",
    );
    if (
      finalDivision.pins.length !== expectedPins.length ||
      finalDivision.pins.some((id, index) => id !== expectedPins[index])
    ) {
      invalid(
        `Removing division-referenced profile ${participantId} in ${groupId} must preserve other pins.`,
      );
    }
    if (refresh) return;
    const captured = finalDivision.captured?.find((entry) => entry.participantId === participantId);
    if (!captured) {
      invalid(
        `Removing division-referenced profile ${participantId} in ${groupId} requires captured display info.`,
      );
    }
    if (captured.displayName !== before.displayName || captured.label !== before.label) {
      invalid(
        `Captured display info for removed division profile ${participantId} in ${groupId} must match the current profile.`,
      );
    }
  }

  private validateProfile(change: ChangeFor<"profile">): void {
    const { groupId, participantId } = change.target;
    const editDescription = `profile edit for ${participantId} in ${groupId}`;
    const before = this.current(change.target, editDescription);
    const guestBefore = before?.guest;
    if (change.op === "put") {
      const nextProfile = putValueFor<"profile">(change);
      if (before && before.label !== nextProfile.label) {
        invalid(
          `Profile label for ${participantId} in ${groupId} is immutable and cannot change from ${before.label}.`,
        );
      }
      if (!before) {
        let additions = this.addedProfileLabels.get(groupId);
        if (!additions) {
          additions = new Map();
          this.addedProfileLabels.set(groupId, additions);
        }
        if (additions.has(nextProfile.label)) {
          invalid(
            `Profile label ${nextProfile.label} for ${participantId} in ${groupId} must be unique within the group.`,
          );
        }
        additions.set(nextProfile.label, participantId);
      }
    }
    const finalProfile = this.final(change.target, editDescription);
    const guestAfter = finalProfile?.guest;
    const roleChanged = guestBefore !== guestAfter;
    const description = roleChanged
      ? `profile structural change for ${participantId} in ${groupId} (guest profile edit)`
      : `guest profile edit for ${participantId} in ${groupId}`;
    const needsSession = guestBefore === true || guestAfter === true || roleChanged;
    if (needsSession) {
      this.requireGuarded(sessionRef(groupId), description);
    }
    const membership = this.finalMembership(groupId, description);
    const session = needsSession ? this.finalSession(groupId, description) : undefined;
    const remainsMember = membership.set.has(participantId);
    const remainsGuest = session?.guests.has(participantId) ?? false;
    if (!finalProfile) {
      if (remainsMember || remainsGuest) {
        invalid(
          `Deleted profile ${participantId} for ${groupId} still remains in membership or guests.`,
        );
      }
      if (before) {
        this.validateProfileRemoval(groupId, participantId, before);
        this.validateDivisionProfileRemoval(groupId, participantId, before);
      }
      return;
    }
    if (finalProfile.guest === false) {
      if (!remainsMember) {
        invalid(
          `Profile ${participantId} for ${groupId} with guest=false requires final membership.`,
        );
      }
      if (remainsGuest) {
        invalid(
          `Profile ${participantId} for ${groupId} with guest=false cannot remain in guests.`,
        );
      }
      return;
    }
    if (!remainsGuest) {
      invalid(`Guest profile ${participantId} for ${groupId} requires final session guestIds.`);
    }
    if (remainsMember) {
      invalid(`Guest profile ${participantId} for ${groupId} cannot remain in membership.`);
    }
  }

  private validateFinalGraph(): void {
    for (const change of this.changes.values()) {
      if (change.op !== "put") {
        continue;
      }
      const targetKey = refKey(change.target);
      for (const dependency of requiredReadRefs(change.target)) {
        if (this.final(dependency, `final graph for ${targetKey}`) === undefined) {
          invalid(`Invalid final graph: ${targetKey} requires ${refKey(dependency)}.`);
        }
      }
    }
  }
}

export function validateClassroomDomain(
  changes: readonly RecordChange[],
  observed: ObservedValues,
  existingProfileLabels: GroupProfileLabels = new Map(),
): void {
  new DomainValidator(changes, observed, existingProfileLabels).run();
}
