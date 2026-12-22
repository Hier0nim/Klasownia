import test from "node:test";
import assert from "node:assert/strict";
import {
  createRosterDraft,
  eligibleOrderedParticipants,
  observeGroup,
  orderedMembers,
  orderedParticipants,
  renameParticipant,
} from "../../../src/features/participants/index.ts";
import type { ClassroomStore } from "../../../src/storage/index.ts";
import { createTestContext, commitToken, rejectionOf } from "../../support/storage/store.ts";
import { installIdbFaultInjector, withStoredDatabase } from "../../support/storage/indexed-db.ts";
import { uuid } from "../../support/records.ts";
import { idSequence, seedGroup, setDraw } from "../../support/storage/participants.ts";

test("observes populated groups atomically, orders eligible people and retains missing-record checks", async (t) => {
  const ctx = createTestContext(t);
  const storage = ctx.storage;
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(1);
  const olaOne = uuid(2);
  const olaTwo = uuid(3);
  const ania = uuid(4);
  const guest = uuid(5);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
      { id: ania, displayName: "Ania", label: 3 },
    ],
    guests: [{ id: guest, displayName: "Gość", label: 4 }],
    absentIds: [olaOne],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: olaTwo,
    queue: [ania, guest],
    noRepeat: 2,
  });

  const snapshot = await observeGroup(store, groupId);
  assert.equal(snapshot.groupId, groupId);
  assert.equal(snapshot.name.value.name, "Klasa");
  assert.equal(snapshot.scope.value.scope, "class");
  assert.equal(snapshot.quick, null);
  assert.deepEqual(
    [...snapshot.profiles.entries()].map(([id, observed]) => [id, observed.value.label]),
    [
      [olaOne, 1],
      [olaTwo, 2],
      [ania, 3],
      [guest, 4],
    ],
  );
  assert.ok(
    [snapshot.scope, snapshot.membership, snapshot.session, snapshot.draw].every(
      (observed) => observed.version.length > 0,
    ),
  );
  assert.deepEqual(
    orderedMembers(snapshot).map((person) => [
      person.participantId,
      person.displayName,
      person.label,
      person.absent,
    ]),
    [
      [olaOne, "Ola", 1, true],
      [olaTwo, "Ola", 2, false],
      [ania, "Ania", 3, false],
    ],
  );
  assert.deepEqual(
    orderedParticipants(snapshot).map((person) => [
      person.participantId,
      person.guest,
      person.absent,
      person.label,
    ]),
    [
      [olaOne, false, true, 1],
      [olaTwo, false, false, 2],
      [ania, false, false, 3],
      [guest, true, false, 4],
    ],
  );
  assert.deepEqual(
    eligibleOrderedParticipants(snapshot).map((person) => person.participantId),
    [olaTwo, ania, guest],
  );

  await withStoredDatabase(ctx.factory, async (db) => {
    await db.transaction("rw", db.profiles, async () => {
      await db.profiles.delete([groupId, olaOne]);
    });
  });
  const corrupted = await rejectionOf(() => observeGroup(store, groupId));
  assert.ok(corrupted instanceof storage.ValidationError);
  assert.match(corrupted.message, /missing profile/i);
});

test("edits a roster draft with paste, search, bulk rename, add, reorder and undo before save", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(20);
  const olaOne = uuid(21);
  const olaTwo = uuid(22);
  const ania = uuid(23);
  const guest = uuid(24);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
      { id: ania, displayName: "Ania", label: 3 },
    ],
    guests: [{ id: guest, displayName: "Gość", label: 4 }],
    absentIds: [olaOne],
  });
  const snapshot = await observeGroup(store, groupId);
  const revisionBefore = await store.getRevision();
  const pendingBefore = await admin.listPending();
  const draft = createRosterDraft(store, snapshot, { newId: idSequence(100) });
  assert.equal(draft.dirty, false);
  assert.deepEqual(
    draft.entries.map((entry) => [entry.participantId, entry.displayName, entry.label]),
    [
      [olaOne, "Ola", 1],
      [olaTwo, "Ola", 2],
      [ania, "Ania", 3],
    ],
  );

  const pasted = draft.pasteNames("  Kasia \n\nOla\n");
  assert.deepEqual(
    pasted.map((entry) => [entry.displayName, entry.label, entry.pending]),
    [
      ["Kasia", 5, true],
      ["Ola", 6, true],
    ],
  );
  assert.deepEqual(
    draft.filtered("ola").map((entry) => entry.participantId),
    [olaOne, olaTwo, pasted[1]!.participantId],
  );
  draft.setDisplayNames([
    { participantId: olaOne, displayName: "Ola A" },
    { participantId: ania, displayName: "Ania B" },
  ]);
  const bartek = draft.addName("Bartek");
  assert.equal(bartek.label, 7);
  assert.equal(bartek.pending, true);
  draft.move(bartek.participantId, 0);
  assert.deepEqual(
    draft.entries.map((entry) => entry.participantId),
    [
      bartek.participantId,
      olaOne,
      olaTwo,
      ania,
      pasted[0]!.participantId,
      pasted[1]!.participantId,
    ],
  );
  assert.equal(draft.removeParticipant(olaOne), true);
  const undone = draft.undoRemoval();
  assert.deepEqual(undone, {
    participantId: olaOne,
    displayName: "Ola A",
    label: 1,
    pending: false,
  });
  assert.deepEqual(
    draft.entries.map((entry) => entry.participantId),
    [
      bartek.participantId,
      olaOne,
      olaTwo,
      ania,
      pasted[0]!.participantId,
      pasted[1]!.participantId,
    ],
  );
  draft.reorder([
    bartek.participantId,
    olaOne,
    olaTwo,
    ania,
    pasted[0]!.participantId,
    pasted[1]!.participantId,
  ]);
  assert.equal(draft.removeParticipant(ania), true);
  assert.equal(draft.dirty, true);
  assert.equal(await store.getRevision(), revisionBefore);
  assert.deepEqual(await admin.listPending(), pendingBefore);
  const beforeSave = await observeGroup(store, groupId);
  assert.deepEqual(beforeSave.membership.value.participantIds, [olaOne, olaTwo, ania]);
  assert.deepEqual(beforeSave.session.value.absentIds, [olaOne]);

  const saved = await draft.save();
  assert.equal(saved.changed, true);
  assert.ok(saved.commit);
  const afterSave = await observeGroup(store, groupId);
  assert.deepEqual(afterSave.order.value.participantIds, [
    bartek.participantId,
    olaOne,
    olaTwo,
    pasted[0]!.participantId,
    pasted[1]!.participantId,
  ]);
  assert.deepEqual(
    draft.entries.map((entry) => [entry.displayName, entry.label, entry.pending]),
    [
      ["Bartek", 7, false],
      ["Ola A", 1, false],
      ["Ola", 2, false],
      ["Kasia", 5, false],
      ["Ola", 6, false],
    ],
  );
  assert.equal(draft.dirty, false);
  const secondSave = await rejectionOf(() => draft.save());
  assert.ok(secondSave instanceof ctx.storage.ValidationError);
  assert.throws(
    () => draft.addName("Po zapisie"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.deepEqual(afterSave.session.value, {
    absentIds: [olaOne],
    guestIds: [guest],
  });
  const revisionAfterSave = await store.getRevision();
  assert.equal(revisionAfterSave, revisionBefore + 1);
  const cleanDraft = createRosterDraft(store, afterSave);
  assert.equal(cleanDraft.dirty, false);
  const cleanSave = await cleanDraft.save();
  assert.deepEqual(cleanSave, { changed: false, commit: null });
  assert.equal(cleanDraft.dirty, false);
  const cleanReuse = await rejectionOf(() => cleanDraft.save());
  assert.ok(cleanReuse instanceof ctx.storage.ValidationError);
  assert.throws(
    () => cleanDraft.addName("Nie"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.equal(await store.getRevision(), revisionAfterSave);
});

test("roster removal keeps a realized draw outcome while capturing the removed namesake", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(40);
  const olaOne = uuid(41);
  const olaTwo = uuid(42);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
    ],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: olaOne,
    queue: [olaTwo],
    noRepeat: 5,
  });
  const snapshot = await observeGroup(store, groupId);
  const draft = createRosterDraft(store, snapshot);
  draft.removeParticipant(olaOne);
  assert.equal(draft.dirty, true);
  const saved = await draft.save();
  assert.equal(saved.changed, true);
  const afterSave = await observeGroup(store, groupId);
  assert.deepEqual(afterSave.draw.value, {
    status: "realized",
    winnerId: olaOne,
    queue: [olaTwo],
    noRepeat: 5,
    captured: [{ participantId: olaOne, displayName: "Ola", label: 1 }],
  });
  assert.equal(afterSave.profiles.has(olaOne), false);
  assert.deepEqual(afterSave.order.value.participantIds, [olaTwo]);
  assert.equal(afterSave.draw.version, commitToken(saved.commit!));
});

test("independent roster edits commute while competing reorder or same-profile edits conflict and keep drafts", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(60);
  const first = uuid(61);
  const second = uuid(62);
  const third = uuid(63);
  await seedGroup(store, {
    groupId,
    members: [
      { id: first, displayName: "Ola", label: 1 },
      { id: second, displayName: "Ola", label: 2 },
      { id: third, displayName: "Ania", label: 3 },
    ],
  });
  const snapshot = await observeGroup(store, groupId);
  const firstDraft = createRosterDraft(store, snapshot);
  const secondDraft = createRosterDraft(store, snapshot);
  firstDraft.setDisplayName(first, "Ola A");
  secondDraft.setDisplayName(second, "Ola B");
  assert.equal((await firstDraft.save()).changed, true);
  assert.equal((await secondDraft.save()).changed, true);
  const renamed = await observeGroup(store, groupId);
  assert.equal(renamed.profiles.get(first)?.value.displayName, "Ola A");
  assert.equal(renamed.profiles.get(second)?.value.displayName, "Ola B");
  assert.equal(renamed.profiles.get(first)?.value.label, 1);
  assert.equal(renamed.profiles.get(second)?.value.label, 2);

  const reorderSnapshot = await observeGroup(store, groupId);
  const reorderOne = createRosterDraft(store, reorderSnapshot);
  const reorderTwo = createRosterDraft(store, reorderSnapshot);
  reorderOne.reorder([second, first, third]);
  reorderTwo.reorder([third, second, first]);
  assert.equal((await reorderOne.save()).changed, true);
  const conflict = await rejectionOf(() => reorderTwo.save());
  assert.ok(conflict instanceof ctx.storage.GuardConflictError);
  assert.deepEqual(
    reorderTwo.entries.map((entry) => entry.participantId),
    [third, second, first],
  );
  assert.equal(reorderTwo.dirty, true);
  assert.deepEqual((await observeGroup(store, groupId)).order.value.participantIds, [
    second,
    first,
    third,
  ]);

  const sameProfileSnapshot = await observeGroup(store, groupId);
  const staleDraft = createRosterDraft(store, sameProfileSnapshot);
  staleDraft.setDisplayName(first, "Ola stale");
  await renameParticipant(store, sameProfileSnapshot, first, "Ola current");
  const sameProfileConflict = await rejectionOf(() => staleDraft.save());
  assert.ok(sameProfileConflict instanceof ctx.storage.GuardConflictError);
  assert.equal(
    staleDraft.entries.find((entry) => entry.participantId === first)?.displayName,
    "Ola stale",
  );
  assert.equal(staleDraft.dirty, true);
  assert.equal(
    (await observeGroup(store, groupId)).profiles.get(first)?.value.displayName,
    "Ola current",
  );
});

test("a failed roster write rolls back records and pending bytes while keeping the draft for retry", async (t) => {
  const ctx = createTestContext(t);
  const injector = installIdbFaultInjector();
  try {
    const admin = await ctx.open(
      { kind: "enrolled", workspaceId: uuid(1001) },
      { generation: uuid(1002) },
    );
    const store = admin.store;
    const groupId = uuid(80);
    const member = uuid(81);
    await seedGroup(store, {
      groupId,
      members: [{ id: member, displayName: "Ola", label: 1 }],
    });
    const snapshot = await observeGroup(store, groupId);
    const draft = createRosterDraft(store, snapshot, { newId: idSequence(200) });
    draft.pasteNames("Kasia");
    const revisionBefore = await store.getRevision();
    const pendingBefore = await admin.listPending();
    const entriesBefore = draft.entries;
    injector.setFailure({
      store: "profiles",
      method: "put",
      error: new Error("disk full"),
    });
    const failed = await rejectionOf(() => draft.save());
    assert.match(String(failed), /disk full/);
    assert.equal(await store.getRevision(), revisionBefore);
    assert.deepEqual(await admin.listPending(), pendingBefore);
    assert.deepEqual(draft.entries, entriesBefore);
    assert.equal(draft.dirty, true);
    const unchanged = await observeGroup(store, groupId);
    assert.deepEqual(unchanged.membership.value.participantIds, [member]);
    assert.equal(unchanged.profiles.size, 1);

    injector.setFailure(null);
    const retried = await draft.save();
    assert.equal(retried.changed, true);
    assert.equal(await store.getRevision(), revisionBefore + 1);
    assert.equal((await admin.listPending()).length, pendingBefore.length + 1);
    assert.equal(draft.dirty, false);
  } finally {
    injector.restore();
  }
});

test("roster draft reserves original and generated IDs and validates whole batches before changing entries or labels", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(120);
  const member = uuid(121);
  const guest = uuid(122);
  await seedGroup(store, {
    groupId,
    members: [{ id: member, displayName: "Ola", label: 1 }],
    guests: [{ id: guest, displayName: "Gość", label: 2 }],
  });
  const snapshot = await observeGroup(store, groupId);
  const firstNew = uuid(140);
  const secondNew = uuid(141);
  const ids = [firstNew, firstNew, secondNew, guest, firstNew, secondNew, secondNew];
  const draft = createRosterDraft(store, snapshot, {
    newId: () => ids.shift()!,
  });
  const initialEntries = draft.entries;

  assert.throws(
    () => draft.pasteNames("Pierwsza\nDruga"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.deepEqual(draft.entries, initialEntries);
  assert.equal(draft.dirty, false);
  assert.throws(
    () => draft.pasteNames("Trzecia\nCzwarta"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.deepEqual(draft.entries, initialEntries);
  assert.equal(draft.dirty, false);

  const reusedFirst = draft.addName("Nowa 1");
  assert.equal(reusedFirst.participantId, firstNew);
  assert.equal(reusedFirst.label, 3);
  const reusedSecond = draft.addName("Nowa 2");
  assert.equal(reusedSecond.participantId, secondNew);
  assert.equal(reusedSecond.label, 4);
  assert.equal(draft.removeParticipant(secondNew), true);
  assert.throws(() => draft.addName("Ponownie"), ctx.storage.ValidationError);
  assert.deepEqual(
    draft.entries.map((entry) => entry.participantId),
    [member, firstNew],
  );
  assert.equal(draft.dirty, true);
  assert.equal(await store.getRevision(), 1);
});

test("roster save locks overlapping edits, fails cleanly and becomes single-use after success", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(140);
  const member = uuid(141);
  await seedGroup(store, {
    groupId,
    members: [{ id: member, displayName: "Ola", label: 1 }],
  });
  const snapshot = await observeGroup(store, groupId);
  let releaseFirst!: () => void;
  let gate: Promise<void> | null = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  let failNext = false;
  const controlledStore: ClassroomStore = {
    ...store,
    async transact(request) {
      const currentGate = gate;
      if (currentGate) {
        await currentGate;
      }
      if (failNext) {
        failNext = false;
        throw new Error("temporary failure");
      }
      return await store.transact(request);
    },
  };
  const draft = createRosterDraft(controlledStore, snapshot);
  draft.addName("Kasia");
  const firstSave = draft.save();
  assert.equal(draft.dirty, true);
  assert.throws(
    () => draft.addName("W trakcie"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.throws(
    () => draft.removeParticipant(member),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  const overlapping = await rejectionOf(() => draft.save());
  assert.ok(overlapping instanceof ctx.storage.ValidationError);
  releaseFirst();
  gate = null;
  const result = await firstSave;
  assert.equal(result.changed, true);
  assert.equal(draft.dirty, false);
  assert.equal((await observeGroup(store, groupId)).order.value.participantIds.length, 2);

  const failGroupId = uuid(150);
  const failMember = uuid(151);
  await seedGroup(store, {
    groupId: failGroupId,
    members: [{ id: failMember, displayName: "Ola", label: 1 }],
  });
  const failSnapshot = await observeGroup(store, failGroupId);
  let releaseFail!: () => void;
  let failGate: Promise<void> | null = new Promise((resolve) => {
    releaseFail = resolve;
  });
  const failingStore: ClassroomStore = {
    ...store,
    async transact(request) {
      const currentGate = failGate;
      if (currentGate) {
        await currentGate;
      }
      if (failNext) {
        failNext = false;
        throw new Error("temporary failure");
      }
      return await store.transact(request);
    },
  };
  const failingDraft = createRosterDraft(failingStore, failSnapshot);
  failingDraft.addName("Fail");
  failNext = true;
  const failedSave = failingDraft.save();
  assert.equal(failingDraft.dirty, true);
  assert.throws(
    () => failingDraft.addName("W trakcie"),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  releaseFail();
  failGate = null;
  const failure = await rejectionOf(() => failedSave);
  assert.match(String(failure), /temporary failure/);
  assert.equal(failingDraft.dirty, true);
  assert.deepEqual(
    failingDraft.entries.map((entry) => entry.displayName),
    ["Ola", "Fail"],
  );
  failingDraft.addName("Retry");
  const retried = await failingDraft.save();
  assert.equal(retried.changed, true);
  assert.equal(failingDraft.dirty, false);
  assert.deepEqual((await observeGroup(store, failGroupId)).order.value.participantIds, [
    failMember,
    failingDraft.entries[1]!.participantId,
    failingDraft.entries[2]!.participantId,
  ]);
});
