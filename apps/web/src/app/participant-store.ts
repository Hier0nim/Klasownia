import {
  openClassroomStore,
  GuardConflictError,
  ValidationError,
  type ClassroomStore,
  type StoreAdmin,
} from "../storage/index.ts";
import {
  createClassGroup,
  createRosterDraft,
  orderedMembers,
  orderedParticipants,
  attendancePlan,
  commitPreview,
  type QuickSlotSnapshot,
  type GroupSnapshot,
} from "../features/participants/index.ts";
import type { SavedClass, Roster, Student, Workspace, LockerSession } from "./workspace-schema.ts";
import { updateAttendance } from "../features/losik/turns.ts";
import { updateDivisionAttendance } from "../features/teams/division-model.ts";

import { sampleId } from "./storage.ts";
import { planNewGroup } from "../features/participants/model.ts";
import { previewQuickList } from "../features/participants/quick.ts";
import type { CabinetSet } from "../features/ocenomat/types.ts";
function keyOf(group: GroupSnapshot) {
  return group.groupId === sampleId ? "demo" : group.groupId;
}

export function directoryEntry(group: GroupSnapshot): SavedClass {
  return {
    id: keyOf(group),
    name: group.name.value.name ?? "Szybka lista",
    students: orderedMembers(group).map((person) => ({
      id: person.participantId,
      name: person.displayName,
      label: person.label,
    })),
    ...(group.lifecycle.value.state === "archived" ? { archived: true } : {}),
  };
}

export function sessionRoster(group: GroupSnapshot): Roster {
  return {
    classId: keyOf(group),
    label: group.name.value.name ?? "Szybka lista",
    students: orderedParticipants(group).map((person) => ({
      id: person.participantId,
      name: person.displayName,
      label: person.label,
      ...(person.guest ? { temporary: true } : {}),
    })),
    excluded: [...group.session.value.absentIds],
  };
}

export class CommittedReadError extends Error {
  constructor() {
    super("Zapisano zmiany, ale nie udało się odświeżyć listy. Otwórz stronę ponownie.");
  }
}

export function saveError(error: unknown) {
  if (error instanceof CommittedReadError) return error.message;
  if (error instanceof GuardConflictError)
    return "Lista zmieniła się w innej karcie. Sprawdź aktualne dane przed ponowną zmianą.";
  if (error instanceof ValidationError) return "Sprawdź nazwę i imiona na liście.";
  return "Nie udało się zapisać zmian. Spróbuj ponownie.";
}

export type ParticipantStore = Awaited<ReturnType<typeof openParticipants>>;

/** Persist each affected queue with the attendance change, including queues outside the open tool. */
export async function planAttendance(
  store: ClassroomStore,
  group: GroupSnapshot,
  present: ReadonlySet<string>,
  added: readonly Student[],
  editingCabinet?: string,
) {
  const absent = new Set(group.order.value.participantIds.filter((id) => !present.has(id)));
  const removed = group.session.value.guestIds.filter((id) => !present.has(id));
  const plan = attendancePlan(group, absent, added, removed);
  if (!plan.changes.length) return plan;

  const changes = [...plan.changes];
  const roster = sessionRoster(group);
  roster.students = [...roster.students.filter((p) => !p.temporary || present.has(p.id)), ...added];
  roster.excluded = [...absent];
  for (const { target, value, version } of await store.list<"cabinet">({ kind: "cabinet" })) {
    const { machine, session } = value;
    if (machine.id === editingCabinet || session?.rosterKey !== "class:" + roster.classId) continue;
    const next = { ...session };
    applyLockerRoster(next, roster);
    if (
      next.current === session.current &&
      JSON.stringify(next.queue) === JSON.stringify(session.queue)
    )
      continue;
    changes.push({ op: "put", target, expected: version, value: { machine, session: next } });
  }
  return { ...plan, changes };
}

export function projectLocker(session: LockerSession, group: GroupSnapshot) {
  if (group.lifecycle.value.state !== "active") return;
  applyLockerRoster(session, sessionRoster(group));
}

function applyLockerRoster(session: LockerSession, roster: Roster) {
  const students = roster.students.filter((person) => !roster.excluded.includes(person.id));
  updateAttendance(session, students);
  Object.assign(session, {
    students,
    roster: roster.students,
    rosterLabel: roster.label,
    guests: students.filter((person) => person.temporary),
  });
}

/** Keep drawn teams until explicit refresh while the other tools follow the current roster. */
export function projectSession(
  state: Workspace,
  tool: "losik" | "sklady" | "gramy",
  group: GroupSnapshot,
  refresh = false,
) {
  const list = state.sources[tool];
  if (
    group.lifecycle.value.state !== "active" ||
    !list ||
    list.classId !== keyOf(group) ||
    (tool === "gramy" && state.game.stage !== "setup")
  )
    return;
  const next = sessionRoster(group);
  if (!refresh && tool === "sklady" && state.groups.teams.length) {
    const members = new Set(group.membership.value.participantIds);
    next.students = [
      ...list.students.filter((person) => !person.temporary),
      ...next.students.filter((person) => person.temporary),
    ];
    if (group.scope.value.scope === "class") next.label = list.label;
    next.excluded = next.excluded.filter((id) => next.students.some((person) => person.id === id));
    for (const person of next.students)
      if (!person.temporary && !members.has(person.id)) next.excluded.push(person.id);
  }
  if (JSON.stringify(list) === JSON.stringify(next)) return;
  state.sources[tool] = next;
  if (tool === "losik")
    updateAttendance(
      state.picker,
      next.students.filter((person) => !next.excluded.includes(person.id)),
    );
  if (tool === "sklady") reconcileTeams(state, group);
}

/** Apply live attendance to a lineup without reshuffling its members. */
export function reconcileTeams(state: Workspace, group: GroupSnapshot) {
  const roster = state.sources.sklady;
  const division = state.groups;
  const present = roster.students.filter((person) => !roster.excluded.includes(person.id));
  // Keep removed members in their previous teams until refresh. Changes to live
  // attendance still apply immediately to everyone who remains on the roster.
  const assigned = new Set(
    division.teams.flatMap((team) => team.members.map((person) => person.id)),
  );
  const retained = roster.students.filter(
    (person) => !person.temporary && !group.profiles.has(person.id) && assigned.has(person.id),
  );
  updateDivisionAttendance(division, [...present, ...retained]);
}

export function prepareRosterDraft(
  store: ClassroomStore,
  group: GroupSnapshot,
  students: Student[],
) {
  const draft = createRosterDraft(store, group);
  const ids = new Set(students.map((person) => person.id));
  for (const entry of draft.entries)
    if (!ids.has(entry.participantId)) draft.removeParticipant(entry.participantId);
  const order = students.map((person) => {
    if (!group.profiles.has(person.id)) return draft.addName(person.name).participantId;
    draft.setDisplayName(person.id, person.name);
    return person.id;
  });
  draft.reorder(order);
  return draft;
}

export async function openParticipants(
  sample: SavedClass,
  example: CabinetSet,
  changed: (removed?: string) => void,
  failed: () => void,
  options: { readonly admin?: StoreAdmin; readonly seed?: boolean } = {},
) {
  const admin = options.admin ?? (await openClassroomStore({ kind: "unpaired" }));
  const { store } = admin;
  const groups = new Map<string, GroupSnapshot>();
  const watchers = new Map<string, () => void>();
  let ready = false;
  function publish(id: string, group: GroupSnapshot | null) {
    const key = id === sampleId ? "demo" : id;
    const previous = groups.get(key);
    if (JSON.stringify(previous?.guards) === JSON.stringify(group?.guards)) return;
    if (group) groups.set(key, group);
    else groups.delete(key);
    if (ready) changed(group ? undefined : key);
  }
  function watch(id: string) {
    watchers.get(id)?.();
    watchers.set(
      id,
      store.subscribeGroup(id, (group) => publish(id, group), { onError: failed }),
    );
  }
  async function load(id: string) {
    const group = await store.readGroup(id);
    watch(id);
    publish(id, group);
    return group;
  }
  // A retry after a successful creation would insert another class.
  async function refresh(id: string) {
    try {
      return await load(id);
    } catch {
      failed();
      throw new CommittedReadError();
    }
  }
  try {
    if ((options.seed ?? true) && (await store.getRevision()) === 0) {
      let first = true;
      try {
        const group = planNewGroup(
          { scope: "class", tool: null },
          sample.name,
          sample.students.map((s) => s.name),
          () => {
            if (!first) return crypto.randomUUID();
            first = false;
            return sampleId;
          },
        );
        // The example class guards the entire seed against two simultaneous first visits.
        await store.transact({
          fence: store.fence,
          guards: [],
          changes: [
            ...group.changes,
            {
              op: "put",
              target: { kind: "cabinet", cabinetId: example.id },
              expected: "absent",
              value: { machine: example },
            },
          ],
        });
      } catch (error) {
        if (!(error instanceof GuardConflictError)) throw error;
      }
    }
    const entries = await store.listDirectory();
    await Promise.all(entries.map((entry) => load(entry.groupId)));
    store.subscribeDirectory(
      (directory) => {
        const current = new Set(directory.map((entry) => entry.groupId));
        for (const [id, stop] of watchers) {
          if (current.has(id)) continue;
          stop();
          watchers.delete(id);
          publish(id, null);
        }
        for (const id of current) if (!watchers.has(id)) watch(id);
      },
      { onError: failed },
    );
    ready = true;
  } catch (error) {
    admin.close();
    throw error;
  }

  async function saveRoster(group: GroupSnapshot | undefined, students: Student[], name?: string) {
    if (!group) {
      const ids = [crypto.randomUUID(), ...students.map((person) => person.id)];
      const created = await createClassGroup(
        store,
        name ?? "",
        students.map((person) => person.name),
        { newId: () => ids.shift()! },
      );
      return refresh(created.groupId);
    }
    const draft = prepareRosterDraft(store, group, students);
    await draft.save(name);
    return refresh(group.groupId);
  }
  async function saveAttendance(
    group: GroupSnapshot,
    present: ReadonlySet<string>,
    added: Student[],
  ) {
    const commit = await commitPreview(store, await planAttendance(store, group, present, added));
    return commit ? refresh(group.groupId) : load(group.groupId);
  }
  async function saveQuick(slot: QuickSlotSnapshot, students: Student[]) {
    const plan = previewQuickList(
      slot,
      students.map((person) => person.name),
    );
    await commitPreview(store, plan);
    return refresh(plan.newList.groupId);
  }
  async function reload() {
    const directory = await store.listDirectory();
    const current = new Set(directory.map((entry) => entry.groupId));
    for (const id of watchers.keys()) {
      if (current.has(id)) continue;
      watchers.get(id)?.();
      watchers.delete(id);
      publish(id, null);
    }
    await Promise.all(directory.map((entry) => load(entry.groupId)));
  }
  return {
    admin,
    store,
    groups,
    reload,
    refresh,
    saveRoster,
    saveAttendance,
    saveQuick,
    close: admin.close,
  };
}
