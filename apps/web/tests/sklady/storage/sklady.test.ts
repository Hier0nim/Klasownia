import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeDivision,
  encodeDivision,
  saveRosterWithDivision,
} from "../../../src/app/group-work.ts";
import { planAttendance, sessionRoster } from "../../../src/app/participant-store.ts";
import type { Division, Student } from "../../../src/app/workspace-schema.ts";
import {
  commitPreview,
  createQuickList,
  observeGroup,
  observeQuickSlot,
  previewDeleteGroup,
  previewNewLesson,
  previewReplaceQuickList,
  promoteGroup,
  renameParticipant,
  setAbsent,
} from "../../../src/features/participants/index.ts";
import { transactGroupChanges } from "../../../src/features/participants/model.ts";
import { currentTeams, planArrangement } from "../../../src/features/teams/arrangement.ts";
import { drawDivision } from "../../../src/features/teams/division-model.ts";
import type { ClassroomStore, GroupSnapshot } from "../../../src/storage/index.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { divisionRef, profileRef, scopeRef, uuid } from "../../support/records.ts";
import { seedGroup } from "../../support/storage/participants.ts";

const groupId = uuid(9);
const members = ["Ola", "Jan", "Ewa", "Ada", "Iga"].map((displayName, i) => ({
  id: uuid(i + 1),
  displayName,
  label: i + 1,
}));

function presentStudents(group: GroupSnapshot): Student[] {
  const roster = sessionRoster(group);
  return roster.students.filter((person) => !roster.excluded.includes(person.id));
}

function drawnDivision(
  group: GroupSnapshot,
  settings: Pick<Division, "mode" | "count" | "size"> = { mode: "count", count: 2, size: 2 },
): Division {
  const division: Division = { ...settings, teams: [], locked: [] };
  assert.equal(drawDivision(division, presentStudents(group)), true);
  return division;
}

async function saveDivision(store: ClassroomStore, id: string, division: Division) {
  const group = await observeGroup(store, id);
  const value = encodeDivision(division, group);
  return await transactGroupChanges(store, group, [
    { op: "put", target: divisionRef(id), expected: group.division.version, value },
  ]);
}

test("returning pupils stay on the smallest team after reopening, even with a guest leaving", async (t) => {
  const { store } = await createTestContext(t).open();
  await seedGroup(store, { groupId, members: members.slice(0, 4), guests: members.slice(4) });
  const read = () => store.readGroup(groupId);
  const people = presentStudents(await read());
  const [a, b, c, d, guest] = people.map((p) => p.id);
  await saveDivision(store, groupId, {
    mode: "count",
    count: 2,
    size: 2,
    locked: [a!, b!],
    teams: [
      { name: "A", members: [people[0]!, people[1]!, people[4]!] },
      { name: "B", members: [people[2]!, people[3]!] },
    ],
  });
  const before = await read();
  const teamIds = decodeDivision(before).teams.map((team) => team.teamId);
  await commitPreview(store, await planAttendance(store, before, new Set([b!, d!, guest!]), []));
  await commitPreview(store, await planAttendance(store, await read(), new Set([b!, c!, d!]), []));
  const saved = decodeDivision(await read());
  assert.deepEqual(
    saved.teams.map((team) => team.members.map((p) => p.id)),
    [[b, c], [d]],
  );
  assert.deepEqual(
    saved.teams.map((team) => team.teamId),
    teamIds,
  );
  assert.deepEqual(saved.locked, [b]);
});

test("one roster edit can remove and place pupils in an existing division", async (t) => {
  const { store } = await createTestContext(t).open();
  await seedGroup(store, {
    groupId,
    scope: { scope: "named", tool: "sklady" },
    members: members.slice(0, 4),
    guests: members.slice(4),
  });
  const refresh = () => observeGroup(store, groupId);
  const division = drawnDivision(await refresh());
  division.locked = [uuid(1), uuid(2)];
  await saveDivision(store, groupId, division);
  const before = await refresh();
  const beforeRevision = await store.getRevision();
  const students = presentStudents(before).filter((p) => p.id !== uuid(1) && !p.temporary);
  students.push({ id: uuid(20), name: "Renata" });
  const saved = await saveRosterWithDivision(
    { store, refresh },
    before,
    students,
    decodeDivision(before),
  );
  assert.equal(await store.getRevision(), beforeRevision + 1);
  assert.deepEqual(saved.session.value.guestIds, [uuid(5)]);
  const result = decodeDivision(saved);
  assert.deepEqual(result.locked, [uuid(2)]);
  assert.deepEqual(result.teams.flatMap((team) => team.members.map((p) => p.name)).sort(), [
    "Ada",
    "Ewa",
    "Iga",
    "Jan",
    "Renata",
  ]);
});

test("named copies guard profiles and survive source deletion, restore and independent removal", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(30) });
  const { store } = source;
  const read = () => observeGroup(store, groupId);
  await seedGroup(store, { groupId, members: members.slice(0, 4), guests: members.slice(4) });
  const division = drawnDivision(await read());
  division.locked = [uuid(5)];
  await saveDivision(store, groupId, division);
  const group = await read();
  assert.ok(group.division.value.status === "realized");
  const snapshot = currentTeams(group).snapshot;
  const first = planArrangement(group, "Pierwszy");
  const stale = planArrangement(group, "Drugi");
  await commitPreview(store, first);
  const [copy] = await store.list<"arrangement">({ kind: "arrangement" });
  assert.ok(copy);
  assert.deepEqual(copy.value, { name: "Pierwszy", ...snapshot });
  assert.equal(copy.value.people.find((p) => p.participantId === uuid(5))?.guest, true);
  await renameParticipant(store, group, uuid(1), "Nowe imię");
  await assert.rejects(commitPreview(store, stale), { name: "GuardConflictError" });
  await assert.rejects(
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target: copy.target, expected: copy.version, value: copy.value }],
    }),
    /immutable/,
  );
  await commitPreview(store, await previewDeleteGroup(store, groupId));
  assert.deepEqual(await store.read(copy.target), copy);
  const text = await source.exportBackup();
  const target = await ctx.open();
  const preview = target.previewBackup(text);
  assert.equal(preview.groups, 0);
  assert.equal(preview.arrangements, 1);
  await preview.restore();
  assert.equal(await target.exportBackup(), text);
  const identities = await target.store.observe([scopeRef(groupId), profileRef(groupId, uuid(1))]);
  assert.deepEqual(
    identities.records.map((row) => row.status),
    ["deleted", "deleted"],
  );
  await assert.rejects(
    seedGroup(target.store, { groupId, members }),
    ctx.storage.GuardConflictError,
  );
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: [{ op: "remove", target: copy.target, expected: copy.version }],
  });
  assert.deepEqual(await store.list({ kind: "arrangement" }), []);
  assert.equal(await target.exportBackup(), text);
});

test("new lesson removes both guest pins, preserves names and teams through restore until reviewed refresh", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(30) });
  const { store } = source;
  const read = () => observeGroup(store, groupId);
  await seedGroup(store, { groupId, members: members.slice(0, 3), guests: members.slice(3) });
  const division = drawnDivision(await read());
  division.locked = [uuid(1), uuid(4), uuid(5)];
  await saveDivision(store, groupId, division);
  const before = (await read()).division.value;
  assert.ok(before.status === "realized");
  await commitPreview(store, await previewNewLesson(store, groupId));
  const saved = (await read()).division.value;
  assert.ok(saved.status === "realized");
  assert.deepEqual(saved.teams, before.teams);
  assert.deepEqual(saved.pins, [uuid(1)]);
  assert.deepEqual(
    saved.captured?.map((person) => ({
      participantId: person.participantId,
      displayName: person.displayName,
      label: person.label,
      guest: person.guest,
    })),
    [
      { participantId: uuid(4), displayName: "Ada", label: 4, guest: true },
      { participantId: uuid(5), displayName: "Iga", label: 5, guest: true },
    ],
  );
  await commitPreview(store, planArrangement(await read(), "Przed odświeżeniem"));
  const target = await ctx.open();
  const text = await source.exportBackup();
  const file = JSON.parse(text);
  const divisionRow = file.records.find(
    (row: { target: { kind: string } }) => row.target.kind === "division",
  );
  divisionRow.value.pins.push(uuid(4));
  assert.throws(() => target.previewBackup(JSON.stringify(file)));
  await target.previewBackup(text).restore();
  assert.equal(await target.exportBackup(), text);
  const [copy] = await target.store.list<"arrangement">({ kind: "arrangement" });
  assert.deepEqual(
    copy?.value.division.captured?.map((person) => person.guest),
    [true, true],
  );
  const restored = await observeGroup(target.store, groupId);
  const decoded = decodeDivision(restored);
  assert.deepEqual(
    decoded.teams.flatMap((team) => team.members.map((person) => person.id)).sort(),
    [uuid(1), uuid(2), uuid(3)].sort(),
  );
  assert.deepEqual(decoded.locked, [uuid(1)]);
  const refresh = encodeDivision(decoded, restored);
  await transactGroupChanges(target.store, restored, [
    {
      op: "put",
      target: divisionRef(groupId),
      expected: restored.division.version,
      value: refresh,
    },
  ]);
  const after = (await observeGroup(target.store, groupId)).division.value;
  assert.ok(after.status === "realized");
  assert.deepEqual(
    after.teams,
    before.teams.map((team) => ({
      ...team,
      participantIds: team.participantIds.filter((id) => id !== uuid(4) && id !== uuid(5)),
    })),
  );
  assert.deepEqual(after.pins, [uuid(1)]);
  assert.equal(after.captured, undefined);
  // Only the frozen arrangement still refers to these former guests.
  const fresh = createTestContext(t);
  const destination = await fresh.open();
  await destination.previewBackup(await target.exportBackup()).restore();
  const guests = await destination.store.observe([
    profileRef(groupId, uuid(4)),
    profileRef(groupId, uuid(5)),
  ]);
  assert.deepEqual(
    guests.records.map((row) => row.status),
    ["deleted", "deleted"],
  );
});

test("v1 backups without divisions initialize empty slots", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(30) });
  await seedGroup(source.store, { groupId, members });
  const file = JSON.parse(await source.exportBackup());
  file.version = 1;
  file.records = file.records.filter(
    (row: { target: { kind: string } }) => row.target.kind !== "division",
  );
  const target = await ctx.open();
  await target.previewBackup(JSON.stringify(file)).restore();
  assert.deepEqual((await observeGroup(target.store, groupId)).division.value, {
    status: "empty",
  });
});

test("100 shuffles and 20 attendance changes keep one division and stable pinned team across promotion", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open();
  const { store } = admin;
  const slot = () => observeQuickSlot(store, "sklady");
  const group = await createQuickList(
    store,
    await slot(),
    members.map((p) => p.displayName),
  );
  const read = () => observeGroup(store, group.groupId);
  await saveDivision(store, group.groupId, drawnDivision(await read()));
  const first = await read();
  assert.ok(first.division.value.status === "realized");
  const ids = first.division.value.teams.map((team) => team.teamId);
  const pinned = first.division.value.teams[0]!.participantIds[0]!;
  const absent = first.division.value.teams[1]!.participantIds[0]!;
  const replace = previewReplaceQuickList(await slot(), ["Ala"]);
  const pinSnapshot = await read();
  const pinnedDivision = decodeDivision(pinSnapshot);
  pinnedDivision.locked = [pinned];
  await saveDivision(store, group.groupId, pinnedDivision);
  await assert.rejects(commitPreview(store, replace), { name: "GuardConflictError" });
  for (let i = 0; i < 100; i++) {
    if (i % 5 === 0) {
      const snapshot = await read();
      await setAbsent(store, snapshot, [absent], i % 10 === 0);
      assert.deepEqual((await read()).division, snapshot.division);
    }
    const snapshot = await read();
    const division = decodeDivision(snapshot);
    drawDivision(division, presentStudents(snapshot));
    await saveDivision(store, group.groupId, division);
    const current = (await read()).division.value;
    assert.ok(current.status === "realized");
    assert.deepEqual(
      current.teams.map((team) => team.teamId),
      ids,
    );
    assert.ok(current.teams[0]!.participantIds.includes(pinned));
    assert.equal(
      current.teams.some((team) => team.participantIds.includes(absent)),
      i % 10 >= 5,
    );
  }
  const last = await read();
  await promoteGroup(store, last, "7B");
  const reopened = await ctx.open();
  assert.deepEqual((await observeGroup(reopened.store, group.groupId)).division, last.division);
  const rows = JSON.parse(await reopened.exportBackup()).records;
  assert.equal(
    rows.filter((r: { target: { kind: string } }) => r.target.kind === "division").length,
    1,
  );
  const deletion = await previewDeleteGroup(store, group.groupId);
  assert.deepEqual(deletion.division, last.division.value);
  await commitPreview(store, deletion);
  assert.ok(!(await store.read(divisionRef(group.groupId))));
});

test("division writes reject stale snapshots, absent pins and ineligible assignments", async (t) => {
  const ctx = createTestContext(t);
  const { store } = await ctx.open();
  const read = () => observeGroup(store, groupId);
  await seedGroup(store, { groupId, members });
  await saveDivision(store, groupId, drawnDivision(await read()));
  const stale = await read();
  const proposed = decodeDivision(stale);
  drawDivision(proposed, presentStudents(stale));
  const value = encodeDivision(proposed, stale);
  await setAbsent(store, stale, [uuid(5)], true);
  await assert.rejects(
    transactGroupChanges(store, stale, [
      { op: "put", target: divisionRef(groupId), expected: stale.division.version, value },
    ]),
    { name: "GuardConflictError" },
  );
  const fresh = await read();
  const current = fresh.division.value;
  assert.ok(current.status === "realized");
  await assert.rejects(
    transactGroupChanges(store, fresh, [
      {
        op: "put",
        target: divisionRef(groupId),
        expected: fresh.division.version,
        value: { ...current, pins: [uuid(5)] },
      },
    ]),
    /Cannot pin absent participant/,
  );
  const decoded = decodeDivision(fresh);
  const previous = current.teams.findIndex((team) => team.participantIds.includes(uuid(5)));
  assert.ok(previous >= 0);
  decoded.teams[(previous + 1) % decoded.teams.length]!.members.push({
    id: uuid(5),
    name: "Iga",
  });
  const forged = encodeDivision(decoded, fresh);
  await assert.rejects(
    transactGroupChanges(store, fresh, [
      { op: "put", target: divisionRef(groupId), expected: fresh.division.version, value: forged },
    ]),
    /Cannot assign ineligible participant/,
  );
});
