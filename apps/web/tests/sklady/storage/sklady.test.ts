import test from "node:test";
import assert from "node:assert/strict";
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
import { currentTeams, planArrangement } from "../../../src/features/teams/arrangement.ts";
import {
  planMoveDivision,
  planPinDivision,
  planRefreshDivision,
  planShuffleDivision,
} from "../../../src/features/teams/division-command.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { divisionRef, profileRef, scopeRef, uuid } from "../../support/records.ts";
import { seedGroup } from "../../support/storage/participants.ts";

const groupId = uuid(9);
const members = ["Ola", "Jan", "Ewa", "Ada", "Iga"].map((displayName, i) => ({
  id: uuid(i + 1),
  displayName,
  label: i + 1,
}));
const count = { mode: "count", value: 2 } as const;

test("named copies guard profiles and survive source deletion, restore and independent removal", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(30) });
  const { store } = source;
  const read = () => observeGroup(store, groupId);
  await seedGroup(store, { groupId, members: members.slice(0, 4), guests: members.slice(4) });
  await commitPreview(store, planShuffleDivision(await read(), count));
  await commitPreview(store, planPinDivision(await read(), uuid(5), true)!);
  const group = await read();
  const first = planArrangement(group, "Pierwszy");
  const stale = planArrangement(group, "Drugi");
  await commitPreview(store, first);
  const [copy] = await store.list<"arrangement">({ kind: "arrangement" });
  assert.ok(copy);
  assert.deepEqual(copy.value, { name: "Pierwszy", ...currentTeams(group).snapshot });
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
  await commitPreview(store, planShuffleDivision(await read(), count));
  for (const id of [1, 4, 5]) {
    await commitPreview(store, planPinDivision(await read(), uuid(id), true)!);
  }
  const before = (await read()).division.value;
  assert.ok(before.status === "realized");
  await commitPreview(store, await previewNewLesson(store, groupId));
  const saved = (await read()).division.value;
  assert.ok(saved.status === "realized");
  assert.deepEqual(saved.teams, before.teams);
  assert.deepEqual(saved.pins, [uuid(1)]);
  assert.deepEqual(
    saved.captured?.map((p) => p.displayName),
    ["Ada", "Iga"],
  );
  await commitPreview(store, planArrangement(await read(), "Przed odświeżeniem"));
  const target = await ctx.open();
  const text = await source.exportBackup();
  const file = JSON.parse(text);
  const division = file.records.find(
    (row: { target: { kind: string } }) => row.target.kind === "division",
  );
  division.value.pins.push(uuid(4));
  assert.throws(() => target.previewBackup(JSON.stringify(file)));
  await target.previewBackup(text).restore();
  assert.equal(await target.exportBackup(), text);
  const [copy] = await target.store.list<"arrangement">({ kind: "arrangement" });
  assert.deepEqual(
    copy?.value.division.captured?.map((p) => p.guest),
    [true, true],
  );
  const restored = await observeGroup(target.store, groupId);
  const refresh = planRefreshDivision(restored)!;
  assert.deepEqual(refresh.difference.removed.map((p) => p.displayName).sort(), ["Ada", "Iga"]);
  await commitPreview(target.store, refresh);
  const after = (await observeGroup(target.store, groupId)).division.value;
  assert.ok(after.status === "realized");
  assert.deepEqual(
    after.teams,
    before.teams.map((team) => ({
      ...team,
      participantIds: team.participantIds.filter((id) => id !== uuid(4) && id !== uuid(5)),
    })),
  );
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
  const first = planShuffleDivision(await read(), count, { random: () => 0.99 });
  await commitPreview(store, first);
  assert.ok(first.division.status === "realized");
  const ids = first.division.teams.map((team) => team.teamId);
  const pinned = first.division.teams[0]!.participantIds[0]!;
  const absent = first.division.teams[1]!.participantIds[0]!;
  const replace = previewReplaceQuickList(await slot(), ["Ala"]);
  await commitPreview(store, planPinDivision(await read(), pinned, true)!);
  await assert.rejects(commitPreview(store, replace), { name: "GuardConflictError" });
  for (let i = 0; i < 100; i++) {
    if (i % 5 === 0) {
      const snapshot = await read();
      await setAbsent(store, snapshot, [absent], i % 10 === 0);
      assert.deepEqual((await read()).division, snapshot.division);
    }
    await commitPreview(store, planShuffleDivision(await read(), count));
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

test("size limits, stale changes, ineligible assignments and balanced pins are checked", async (t) => {
  const ctx = createTestContext(t);
  const { store } = await ctx.open();
  const read = () => observeGroup(store, groupId);
  await seedGroup(store, { groupId, members });
  const first = planShuffleDivision(
    await read(),
    { mode: "size", value: 2 },
    { random: () => 0.99 },
  );
  await commitPreview(store, first);
  assert.ok(first.division.status === "realized");
  const [a, b] = first.division.teams;
  const snapshot = await read();
  assert.throws(() => planMoveDivision(snapshot, uuid(5), a!.teamId), /full/);
  await setAbsent(store, snapshot, [uuid(5)], true);
  await assert.rejects(commitPreview(store, planShuffleDivision(snapshot, count)), {
    name: "GuardConflictError",
  });
  const stale = await read();
  assert.throws(() => planPinDivision(stale, uuid(5), true));
  const forged = planShuffleDivision(stale, count);
  assert.ok(forged.division.status === "realized");
  (forged.division.teams[0]!.participantIds as string[]).push(uuid(5));
  await assert.rejects(commitPreview(store, forged), /ineligible/);
  await setAbsent(store, stale, [uuid(5)], false);
  await commitPreview(store, planShuffleDivision(await read(), count, { random: () => 0.99 }));
  await commitPreview(store, planMoveDivision(await read(), uuid(1), b!.teamId));
  for (const id of [1, 4, 5])
    await commitPreview(store, planPinDivision(await read(), uuid(id), true)!);
  const pinned = await read();
  assert.throws(() => planShuffleDivision(pinned, { mode: "size", value: 2 }), /capacity/);
  const next = planShuffleDivision(pinned, count).division;
  assert.ok(next.status === "realized");
  assert.deepEqual(next.teams[1]!.participantIds, [uuid(4), uuid(5), uuid(1)]);
});
