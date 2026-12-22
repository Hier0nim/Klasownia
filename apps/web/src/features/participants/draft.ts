import { ValidationError } from "../../storage/index.ts";
import { promotionChanges } from "./groups.ts";
import type {
  ClassroomStore,
  CommitResult,
  DivisionRecord,
  ProfileRecord,
  RecordChange,
} from "../../storage/index.ts";
import {
  divisionRef,
  drawRef,
  membershipRef,
  orderRef,
  profileRef,
  sessionRef,
} from "../../classroom/records.ts";
import {
  defaultNewId,
  groupNameChanges,
  parseGroupName,
  matchesParticipant,
  maxProfileLabel,
  parsePastedNames,
  parseParticipantName,
  sameSequence,
  requiredGuardsForChanges,
  updateDivisionForRemovedProfiles,
  updateDrawForRemovedProfiles,
  type GroupSnapshot,
  type ParticipantCreationOptions,
} from "./model.ts";

export interface DraftParticipant {
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
  readonly pending: boolean;
}

export interface RosterSaveResult {
  readonly changed: boolean;
  readonly commit: CommitResult | null;
}

export interface RosterNameUpdate {
  readonly participantId: string;
  readonly displayName: string;
}

export interface RosterDraft {
  readonly entries: readonly DraftParticipant[];
  readonly dirty: boolean;
  filtered(query: string): readonly DraftParticipant[];
  addName(displayName: string): DraftParticipant;
  pasteNames(text: string): readonly DraftParticipant[];
  setDisplayName(participantId: string, displayName: string): void;
  setDisplayNames(updates: readonly RosterNameUpdate[]): void;
  reorder(participantIds: readonly string[]): void;
  move(participantId: string, toIndex: number): void;
  removeParticipant(participantId: string): boolean;
  undoRemoval(): DraftParticipant | null;
  /** Save a roster with its adjusted placements. A class name also promotes a tool list. */
  save(className?: string, division?: DivisionRecord): Promise<RosterSaveResult>;
}

interface DraftEntry {
  readonly participantId: string;
  readonly displayName: string;
  readonly label: number;
}

interface RemovedEntry {
  readonly entry: DraftEntry;
  readonly index: number;
}

export function createRosterDraft(
  store: ClassroomStore,
  snapshot: GroupSnapshot,
  options: ParticipantCreationOptions = {},
): RosterDraft {
  const newId = options.newId ?? defaultNewId;
  const baseMemberIds = new Set(snapshot.membership.value.participantIds);
  let reservedIds = new Set(snapshot.profiles.keys());
  let entries: readonly DraftEntry[] = snapshot.order.value.participantIds.map(
    (participantId): DraftEntry => {
      const profile = snapshot.profiles.get(participantId);
      if (!profile) {
        throw new ValidationError(
          `Missing profile for member ${participantId} in group ${snapshot.groupId}.`,
        );
      }
      return {
        participantId,
        displayName: profile.value.displayName,
        label: profile.value.label,
      };
    },
  );
  let nextLabel = maxProfileLabel(snapshot.profiles) + 1;
  const removals: RemovedEntry[] = [];
  let state: "editing" | "saving" | "saved" = "editing";

  const assertEditable = (): void => {
    if (state === "saving") {
      throw new ValidationError("Roster draft is saving.");
    }
    if (state === "saved") {
      throw new ValidationError("Roster draft was already saved.");
    }
  };

  const toParticipant = (entry: DraftEntry): DraftParticipant => ({
    participantId: entry.participantId,
    displayName: entry.displayName,
    label: entry.label,
    pending: state !== "saved" && !baseMemberIds.has(entry.participantId),
  });

  const currentEntries = (): readonly DraftParticipant[] => entries.map(toParticipant);

  const findIndex = (participantId: string): number =>
    entries.findIndex((entry) => entry.participantId === participantId);

  const hasChanges = (): boolean => {
    const baseIds = snapshot.order.value.participantIds;
    if (
      !sameSequence(
        baseIds,
        entries.map((entry) => entry.participantId),
      )
    ) {
      return true;
    }
    return entries.some((entry) => {
      const baseProfile = snapshot.profiles.get(entry.participantId)?.value;
      return !baseProfile || baseProfile.displayName !== entry.displayName;
    });
  };

  const addParsedNames = (validatedNames: readonly string[]): readonly DraftParticipant[] => {
    if (validatedNames.length === 0) {
      return [];
    }
    let labelCursor = nextLabel;
    const additions: DraftEntry[] = [];
    const nextReservedIds = new Set(reservedIds);
    for (const displayName of validatedNames) {
      const participantId = newId();
      if (nextReservedIds.has(participantId)) {
        throw new ValidationError(`Generated participant ID ${participantId} is already reserved.`);
      }
      nextReservedIds.add(participantId);
      additions.push({ participantId, displayName, label: labelCursor });
      labelCursor += 1;
    }
    reservedIds = nextReservedIds;
    entries = [...entries, ...additions];
    nextLabel = labelCursor;
    return additions.map(toParticipant);
  };

  const buildChanges = (division?: DivisionRecord): readonly RecordChange[] => {
    const groupId = snapshot.groupId;
    const baseIds = snapshot.order.value.participantIds;
    const finalIds = entries.map((entry) => entry.participantId);
    const finalSet = new Set(finalIds);
    const removedIds = baseIds.filter((id) => !finalSet.has(id));
    const addedEntries = entries.filter((entry) => !baseMemberIds.has(entry.participantId));
    const keptEntries = entries.filter((entry) => baseMemberIds.has(entry.participantId));
    const membershipChanged = removedIds.length > 0 || addedEntries.length > 0;
    const orderChanged = !sameSequence(baseIds, finalIds);
    const changes: RecordChange[] = [];

    if (membershipChanged) {
      changes.push({
        op: "put",
        target: membershipRef(groupId),
        expected: snapshot.membership.version,
        value: { participantIds: finalIds },
      });
    }
    if (membershipChanged || orderChanged) {
      changes.push({
        op: "put",
        target: orderRef(groupId),
        expected: snapshot.order.version,
        value: { participantIds: finalIds },
      });
    }
    const removedProfiles = new Map<string, ProfileRecord>();
    for (const participantId of removedIds) {
      const profile = snapshot.profiles.get(participantId);
      if (!profile) {
        throw new ValidationError(
          `Missing profile for removed member ${participantId} in group ${groupId}.`,
        );
      }
      removedProfiles.set(participantId, profile.value);
      changes.push({
        op: "remove",
        target: profileRef(groupId, participantId),
        expected: profile.version,
      });
    }
    for (const entry of addedEntries) {
      changes.push({
        op: "put",
        target: profileRef(groupId, entry.participantId),
        expected: "absent",
        value: {
          displayName: entry.displayName,
          label: entry.label,
          guest: false,
        },
      });
    }
    for (const entry of keptEntries) {
      const profile = snapshot.profiles.get(entry.participantId);
      if (!profile) {
        throw new ValidationError(
          `Missing profile for member ${entry.participantId} in group ${groupId}.`,
        );
      }
      if (profile.value.displayName !== entry.displayName) {
        changes.push({
          op: "put",
          target: profileRef(groupId, entry.participantId),
          expected: profile.version,
          value: {
            displayName: entry.displayName,
            label: profile.value.label,
            guest: false,
          },
        });
      }
    }

    const removedSet = new Set(removedIds);
    const nextAbsent = snapshot.session.value.absentIds.filter(
      (participantId) => !removedSet.has(participantId),
    );
    if (nextAbsent.length !== snapshot.session.value.absentIds.length) {
      changes.push({
        op: "put",
        target: sessionRef(groupId),
        expected: snapshot.session.version,
        value: {
          absentIds: nextAbsent,
          guestIds: [...snapshot.session.value.guestIds],
        },
      });
    }

    const nextDraw = updateDrawForRemovedProfiles(snapshot.draw.value, removedProfiles);
    if (nextDraw !== null) {
      changes.push({
        op: "put",
        target: drawRef(groupId),
        expected: snapshot.draw.version,
        value: nextDraw,
      });
    }
    // A Składy edit has already placed the final roster. A directory edit keeps the old lineup.
    const nextDivision =
      division ?? updateDivisionForRemovedProfiles(snapshot.division.value, removedProfiles);
    if (nextDivision !== null) {
      changes.push({
        op: "put",
        target: divisionRef(groupId),
        expected: snapshot.division.version,
        value: nextDivision,
      });
    }
    return changes;
  };

  const save = async (className?: string, division?: DivisionRecord): Promise<RosterSaveResult> => {
    assertEditable();
    const metadata =
      className === undefined
        ? []
        : snapshot.scope.value.scope === "class"
          ? groupNameChanges(snapshot, parseGroupName(className))
          : promotionChanges(snapshot, className);
    if (!hasChanges() && !metadata.length) {
      state = "saved";
      return { changed: false, commit: null };
    }
    state = "saving";
    try {
      const changes = [...buildChanges(division), ...metadata];
      const commit = await store.transact({
        fence: snapshot.fence,
        changes,
        guards: requiredGuardsForChanges(snapshot, changes, className !== undefined),
      });
      removals.length = 0;
      state = "saved";
      return { changed: true, commit };
    } catch (error) {
      state = "editing";
      throw error;
    }
  };

  return {
    get entries() {
      return currentEntries();
    },
    get dirty() {
      return state === "saved" ? false : hasChanges();
    },
    filtered(query) {
      return currentEntries().filter((entry) => matchesParticipant(entry, query));
    },
    addName(displayName) {
      assertEditable();
      const nextName = parseParticipantName(displayName);
      return addParsedNames([nextName])[0]!;
    },
    pasteNames(text) {
      assertEditable();
      return addParsedNames(parsePastedNames(text));
    },
    setDisplayName(participantId, displayName) {
      assertEditable();
      const nextName = parseParticipantName(displayName);
      const index = findIndex(participantId);
      if (index < 0) {
        throw new ValidationError(`Participant ${participantId} is not in the roster draft.`);
      }
      const current = entries[index]!;
      if (current.displayName !== nextName) {
        entries = [
          ...entries.slice(0, index),
          { ...current, displayName: nextName },
          ...entries.slice(index + 1),
        ];
      }
    },
    setDisplayNames(updates) {
      assertEditable();
      const existingIds = new Set(entries.map((entry) => entry.participantId));
      const seen = new Set<string>();
      const validated = updates.map((update) => {
        if (seen.has(update.participantId)) {
          throw new ValidationError(
            `Duplicate roster update for participant ${update.participantId}.`,
          );
        }
        seen.add(update.participantId);
        if (!existingIds.has(update.participantId)) {
          throw new ValidationError(
            `Participant ${update.participantId} is not in the roster draft.`,
          );
        }
        return {
          participantId: update.participantId,
          displayName: parseParticipantName(update.displayName),
        };
      });
      const names = new Map(validated.map((update) => [update.participantId, update.displayName]));
      entries = entries.map((entry) => {
        const nextName = names.get(entry.participantId);
        return nextName === undefined || nextName === entry.displayName
          ? entry
          : { ...entry, displayName: nextName };
      });
    },
    reorder(participantIds) {
      assertEditable();
      if (
        participantIds.length !== entries.length ||
        new Set(participantIds).size !== participantIds.length
      ) {
        throw new ValidationError("Reorder must list every draft participant once.");
      }
      const byId = new Map(entries.map((entry) => [entry.participantId, entry]));
      const nextEntries: DraftEntry[] = [];
      for (const participantId of participantIds) {
        const entry = byId.get(participantId);
        if (!entry) {
          throw new ValidationError(`Participant ${participantId} is not in the roster draft.`);
        }
        nextEntries.push(entry);
      }
      entries = nextEntries;
    },
    move(participantId, toIndex) {
      assertEditable();
      const fromIndex = findIndex(participantId);
      if (fromIndex < 0) {
        throw new ValidationError(`Participant ${participantId} is not in the roster draft.`);
      }
      if (!Number.isSafeInteger(toIndex) || toIndex < 0 || toIndex >= entries.length) {
        throw new ValidationError("Roster move index is out of bounds.");
      }
      if (fromIndex !== toIndex) {
        const next = [...entries];
        const [entry] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, entry!);
        entries = next;
      }
    },
    removeParticipant(participantId) {
      assertEditable();
      const index = findIndex(participantId);
      if (index < 0) {
        return false;
      }
      const entry = entries[index]!;
      removals.push({ entry, index });
      entries = [...entries.slice(0, index), ...entries.slice(index + 1)];
      return true;
    },
    undoRemoval() {
      assertEditable();
      const removed = removals.pop();
      if (!removed) {
        return null;
      }
      const index = Math.min(removed.index, entries.length);
      entries = [...entries.slice(0, index), removed.entry, ...entries.slice(index)];
      return toParticipant(removed.entry);
    },
    save,
  };
}
