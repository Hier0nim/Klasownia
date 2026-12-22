import test from "node:test";
import assert from "node:assert/strict";
import {
  addGuest,
  commitPreview,
  createQuickList,
  createRosterDraft,
  discoverToolGroups,
  nameQuickGroup,
  observeGroup,
  observeQuickSlot,
  previewDeleteGroup,
  previewPreserveUnderName,
  previewReplaceQuickList,
  promoteGroup,
  renameParticipant,
  setAbsent,
} from "../../../src/features/participants/index.ts";
import { createTestContext, rejectionOf } from "../../support/storage/store.ts";
import { drawRef, profileRef, quickRef, scopeRef, uuid } from "../../support/records.ts";
import { idSequence, setDraw } from "../../support/storage/participants.ts";

test("creates one quick list per tool with fresh namesake IDs and rejects occupied or stale creation", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const empty = await observeQuickSlot(store, "losik");
  assert.equal(empty.group, null);
  assert.equal(empty.quick.value.groupId, null);
  await assert.rejects(createQuickList(store, empty, []), ctx.storage.ValidationError);
  const names = ["Ola", "Ola"];
  const created = await createQuickList(store, empty, names, {
    newId: idSequence(700),
  });
  assert.equal(created.groupId, uuid(700));
  assert.deepEqual(created.participantIds, [uuid(701), uuid(702)]);
  const createdGroup = await observeGroup(store, created.groupId);
  assert.equal(createdGroup.scope.value.scope, "quick");
  assert.equal(createdGroup.scope.value.tool, "losik");
  assert.equal(createdGroup.name.value.name, null);
  assert.deepEqual(
    createdGroup.order.value.participantIds.map((id) => [
      id,
      createdGroup.profiles.get(id)?.value.displayName,
      createdGroup.profiles.get(id)?.value.label,
    ]),
    [
      [uuid(701), "Ola", 1],
      [uuid(702), "Ola", 2],
    ],
  );
  for (const tool of ["sklady", "gramy", "ocenomat"] as const) {
    assert.equal((await store.read(quickRef(tool)))?.value.groupId, null);
  }
  const revision = await store.getRevision();
  const competing = await rejectionOf(() =>
    createQuickList(store, empty, ["Nowa"], { newId: idSequence(710) }),
  );
  assert.ok(competing instanceof ctx.storage.GuardConflictError);
  assert.deepEqual(names, ["Ola", "Ola"]);
  assert.equal(await store.getRevision(), revision);
  assert.equal(await store.read(scopeRef(uuid(710))), undefined);
  assert.equal(await store.read(profileRef(uuid(710), uuid(711))), undefined);

  const occupied = await observeQuickSlot(store, "losik");
  assert.equal(occupied.group?.groupId, created.groupId);
  assert.throws(() => previewReplaceQuickList(occupied, []), ctx.storage.ValidationError);
  const occupiedError = await rejectionOf(() =>
    createQuickList(store, occupied, ["Nowa"], { newId: idSequence(720) }),
  );
  assert.ok(occupiedError instanceof ctx.storage.ValidationError);
  assert.equal(await store.getRevision(), revision);

  const emptySklady = await observeQuickSlot(store, "sklady");
  assert.throws(
    () => previewReplaceQuickList(emptySklady, ["Nowa"]),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
  assert.throws(
    () => previewPreserveUnderName(emptySklady, "Koło", ["Nowa"]),
    (error: unknown) => error instanceof ctx.storage.ValidationError,
  );
});

test("two replacements compete for one slot and the losing proposal can preserve the winner", async (t) => {
  const { open, storage } = createTestContext(t);
  const { store: first } = await open();
  const { store: second } = await open();
  await createQuickList(first, await observeQuickSlot(first, "losik"), ["Ola"]);
  const winner = previewReplaceQuickList(await observeQuickSlot(first, "losik"), ["Jan"]);
  const proposal = previewReplaceQuickList(await observeQuickSlot(second, "losik"), ["Ada"]);
  await commitPreview(first, winner);
  await assert.rejects(commitPreview(second, proposal), storage.GuardConflictError);
  const current = await observeQuickSlot(second, "losik");
  assert.equal(current.group?.groupId, winner.newList.groupId);
  assert.equal(await first.read(scopeRef(proposal.newList.groupId)), undefined);
  const names = proposal.newList.members.map((person) => person.displayName);
  const retry = previewPreserveUnderName(current, "7B", names);
  await commitPreview(second, retry);
  assert.equal((await first.readGroup(winner.newList.groupId)).name.value.name, "7B");
  const saved = await observeQuickSlot(first, "losik");
  assert.ok(saved.group);
  assert.deepEqual(
    [...saved.group.profiles.values()].map((person) => person.value.displayName),
    ["Ada"],
  );
});

test("replaces an occupied quick list atomically only from a fresh preview and keeps input on conflict", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const slot = await observeQuickSlot(store, "losik");
  const created = await createQuickList(store, slot, ["Stara 1", "Stara 2"], {
    newId: idSequence(750),
  });
  const oldGroup = await observeGroup(store, created.groupId);
  const guest = await addGuest(store, oldGroup, "Gość", {
    newId: idSequence(760),
  });
  const withGuest = await observeGroup(store, created.groupId);
  await setAbsent(store, withGuest, [created.participantIds[0]!], true);
  await setDraw(store, created.groupId, {
    status: "realized",
    winnerId: guest.participantId,
    queue: [created.participantIds[1]!],
    noRepeat: 2,
  });
  const occupied = await observeQuickSlot(store, "losik");
  const names = ["Nowa", "Nowa"];
  const preview = previewReplaceQuickList(occupied, names, {
    newId: idSequence(770),
  });
  assert.equal(preview.tool, "losik");
  assert.equal(preview.oldList.groupId, created.groupId);
  assert.deepEqual(
    preview.oldList.members.map((person) => [
      person.participantId,
      person.displayName,
      person.label,
      person.absent,
    ]),
    [
      [created.participantIds[0]!, "Stara 1", 1, true],
      [created.participantIds[1]!, "Stara 2", 2, false],
    ],
  );
  assert.deepEqual(
    preview.oldList.guests.map((person) => [
      person.participantId,
      person.displayName,
      person.label,
    ]),
    [[guest.participantId, "Gość", 3]],
  );
  assert.deepEqual(preview.oldList.draw, {
    status: "realized",
    winnerId: guest.participantId,
    queue: [created.participantIds[1]!],
    noRepeat: 2,
  });
  assert.equal(preview.newList.groupId, uuid(770));
  assert.deepEqual(
    preview.newList.members.map((person) => [
      person.participantId,
      person.displayName,
      person.label,
    ]),
    [
      [uuid(771), "Nowa", 1],
      [uuid(772), "Nowa", 2],
    ],
  );
  assert.deepEqual(preview.newList.guests, []);
  assert.deepEqual(preview.newList.draw, { status: "empty" });
  assert.equal(preview.changes.length > 0, true);
  assert.deepEqual(names, ["Nowa", "Nowa"]);

  await renameParticipant(store, occupied.group!, created.participantIds[1]!, "Stara zmiana");
  const stale = await rejectionOf(() => commitPreview(store, preview));
  assert.ok(stale instanceof ctx.storage.GuardConflictError);
  assert.deepEqual(names, ["Nowa", "Nowa"]);
  const oldStill = await observeGroup(store, created.groupId);
  assert.equal(
    oldStill.profiles.get(created.participantIds[1]!)?.value.displayName,
    "Stara zmiana",
  );
  assert.deepEqual(oldStill.session.value.guestIds, [guest.participantId]);
  assert.deepEqual(oldStill.session.value.absentIds, [created.participantIds[0]!]);
  assert.equal(await store.read(scopeRef(uuid(770))), undefined);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, created.groupId);

  const freshSlot = await observeQuickSlot(store, "losik");
  const freshPreview = previewReplaceQuickList(freshSlot, names, {
    newId: idSequence(780),
  });
  assert.equal(freshPreview.newList.groupId, uuid(780));
  const commit = await commitPreview(store, freshPreview);
  assert.ok(commit);
  const after = await observeGroup(store, uuid(780));
  assert.equal(after.scope.value.scope, "quick");
  assert.equal(after.scope.value.tool, "losik");
  assert.deepEqual(after.membership.value.participantIds, [uuid(781), uuid(782)]);
  assert.deepEqual(
    after.membership.value.participantIds.map((id) => after.profiles.get(id)?.value.label),
    [1, 2],
  );
  assert.deepEqual(after.session.value, { absentIds: [], guestIds: [] });
  assert.equal(await store.read(scopeRef(created.groupId)), undefined);
  assert.equal(await store.read(drawRef(created.groupId)), undefined);
  assert.equal(
    await store.read(profileRef(created.groupId, created.participantIds[0]!)),
    undefined,
  );
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, uuid(780));
  for (const tool of ["sklady", "gramy", "ocenomat"] as const) {
    assert.equal((await store.read(quickRef(tool)))?.value.groupId, null);
  }
});

test("preserves a quick group under a name atomically and names or promotes groups in place", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const slot = await observeQuickSlot(store, "losik");
  const created = await createQuickList(store, slot, ["Ola", "Ania"], {
    newId: idSequence(800),
  });
  const oldGroupId = created.groupId;
  const memberOne = created.participantIds[0]!;
  const memberTwo = created.participantIds[1]!;
  const beforePreserve = await observeGroup(store, oldGroupId);
  const guest = await addGuest(store, beforePreserve, "Gość", {
    newId: idSequence(803),
  });
  const withGuest = await observeGroup(store, oldGroupId);
  await setAbsent(store, withGuest, [memberOne], true);
  await setDraw(store, oldGroupId, {
    status: "realized",
    winnerId: memberTwo,
    queue: [guest.participantId],
    noRepeat: 3,
  });
  const occupied = await observeQuickSlot(store, "losik");
  const oldSnapshot = occupied.group!;
  const preview = previewPreserveUnderName(occupied, "  Koło  ", ["Nowa 1"], {
    newId: idSequence(810),
  });
  assert.equal(preview.name, "Koło");
  assert.equal(preview.oldList.groupId, oldGroupId);
  assert.deepEqual(
    preview.oldList.members.map((person) => [person.displayName, person.label]),
    [
      ["Ola", 1],
      ["Ania", 2],
    ],
  );
  assert.equal(preview.oldList.guests[0]?.displayName, "Gość");
  assert.equal(preview.oldList.draw.status, "realized");
  assert.equal(preview.newList.groupId, uuid(810));
  assert.deepEqual(
    preview.newList.members.map((person) => [
      person.participantId,
      person.displayName,
      person.label,
    ]),
    [[uuid(811), "Nowa 1", 1]],
  );
  assert.ok(
    preview.guards.some(
      (guard) => guard.target.kind === "lifecycle" && guard.target.groupId === oldGroupId,
    ),
  );
  await commitPreview(store, preview);
  const preserved = await observeGroup(store, oldGroupId);
  assert.equal(preserved.scope.value.scope, "named");
  assert.equal(preserved.scope.value.tool, "losik");
  assert.equal(preserved.name.value.name, "Koło");
  assert.deepEqual(preserved.membership.value.participantIds, [memberOne, memberTwo]);
  assert.deepEqual(preserved.session.value, {
    absentIds: [memberOne],
    guestIds: [guest.participantId],
  });
  assert.equal(preserved.draw.version, oldSnapshot.draw.version);
  assert.deepEqual(preserved.draw.value, oldSnapshot.draw.value);
  assert.equal(
    preserved.profiles.get(memberOne)?.version,
    oldSnapshot.profiles.get(memberOne)?.version,
  );
  assert.equal(preserved.profiles.get(guest.participantId)?.value.label, 3);
  const newQuick = await observeGroup(store, uuid(810));
  assert.equal(newQuick.scope.value.scope, "quick");
  assert.equal(newQuick.scope.value.tool, "losik");
  assert.deepEqual(newQuick.membership.value.participantIds, [uuid(811)]);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, uuid(810));

  const newGuest = await addGuest(store, newQuick, "Gość nowy", {
    newId: idSequence(820),
  });
  const quickWithState = await observeGroup(store, uuid(810));
  await setAbsent(store, quickWithState, [uuid(811)], true);
  await setDraw(store, uuid(810), {
    status: "realized",
    winnerId: newGuest.participantId,
    queue: [],
    noRepeat: 1,
  });
  const beforeNaming = await observeGroup(store, uuid(810));
  await nameQuickGroup(store, beforeNaming, "Lista 810");
  const named = await observeGroup(store, uuid(810));
  assert.equal(named.scope.value.scope, "named");
  assert.equal(named.scope.value.tool, "losik");
  assert.equal(named.name.value.name, "Lista 810");
  assert.deepEqual(named.membership.value.participantIds, [uuid(811)]);
  assert.deepEqual(named.session.value, {
    absentIds: [uuid(811)],
    guestIds: [newGuest.participantId],
  });
  assert.equal(named.draw.version, beforeNaming.draw.version);
  assert.deepEqual(named.draw.value, beforeNaming.draw.value);
  assert.equal(named.profiles.get(uuid(811))?.value.label, 1);
  assert.equal(named.profiles.get(newGuest.participantId)?.value.label, 2);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, null);

  const skladySlot = await observeQuickSlot(store, "sklady");
  const skladyQuick = await createQuickList(store, skladySlot, ["Kasia"], {
    newId: idSequence(830),
  });
  let skladyGroup = await observeGroup(store, skladyQuick.groupId);
  const skladyGuest = await addGuest(store, skladyGroup, "Gość składy", {
    newId: idSequence(832),
  });
  skladyGroup = await observeGroup(store, skladyQuick.groupId);
  await setAbsent(store, skladyGroup, [skladyQuick.participantIds[0]!], true);
  const beforeQuickPromotion = await observeGroup(store, skladyQuick.groupId);
  await promoteGroup(store, beforeQuickPromotion, "Klasa Składy");
  const promotedQuick = await observeGroup(store, skladyQuick.groupId);
  assert.equal(promotedQuick.scope.value.scope, "class");
  assert.equal(promotedQuick.scope.value.tool, null);
  assert.equal(promotedQuick.name.value.name, "Klasa Składy");
  assert.deepEqual(promotedQuick.membership.value.participantIds, [skladyQuick.participantIds[0]!]);
  assert.deepEqual(promotedQuick.session.value, {
    absentIds: [skladyQuick.participantIds[0]!],
    guestIds: [skladyGuest.participantId],
  });
  assert.equal(promotedQuick.profiles.get(skladyQuick.participantIds[0]!)?.value.label, 1);
  assert.equal(promotedQuick.profiles.get(skladyGuest.participantId)?.value.label, 2);
  assert.equal((await store.read(quickRef("sklady")))?.value.groupId, null);

  const namedGroup = await observeGroup(store, oldGroupId);
  const beforeNamedPromotion = await observeGroup(store, oldGroupId);
  await promoteGroup(store, namedGroup, "Klasa Koło");
  const promotedNamed = await observeGroup(store, oldGroupId);
  assert.equal(promotedNamed.scope.value.scope, "class");
  assert.equal(promotedNamed.scope.value.tool, null);
  assert.equal(promotedNamed.name.value.name, "Klasa Koło");
  assert.equal(promotedNamed.draw.version, beforeNamedPromotion.draw.version);
  assert.deepEqual(promotedNamed.draw.value, beforeNamedPromotion.draw.value);
  assert.equal(promotedNamed.profiles.get(memberOne)?.value.label, 1);
  for (const tool of ["losik", "sklady", "gramy", "ocenomat"] as const) {
    const directory = await discoverToolGroups(store, tool);
    assert.ok(
      directory.classes.some((entry) => entry.groupId === oldGroupId),
      `missing class in ${tool}`,
    );
  }
  const losikDirectory = await discoverToolGroups(store, "losik");
  assert.ok(losikDirectory.named.some((entry) => entry.groupId === uuid(810)));

  const gramySlot = await observeQuickSlot(store, "gramy");
  const gramyQuick = await createQuickList(store, gramySlot, ["Ola"], {
    newId: idSequence(850),
  });
  const quickDelete = await previewDeleteGroup(store, gramyQuick.groupId);
  assert.deepEqual(
    quickDelete.members.map((person) => [person.participantId, person.displayName]),
    [[gramyQuick.participantIds[0]!, "Ola"]],
  );
  assert.deepEqual(quickDelete.draw, { status: "empty" });
  assert.ok(
    quickDelete.changes.some(
      (change) =>
        change.op === "put" && change.target.kind === "quick" && change.target.tool === "gramy",
    ),
  );
  await commitPreview(store, quickDelete);
  assert.equal(await store.read(scopeRef(gramyQuick.groupId)), undefined);
  assert.equal((await store.read(quickRef("gramy")))?.value.groupId, null);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, null);
  assert.equal((await store.read(quickRef("sklady")))?.value.groupId, null);
});

test("a stale preserve preview conflicts without creating a new quick list and keeps the input name", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const slot = await observeQuickSlot(store, "ocenomat");
  const created = await createQuickList(store, slot, ["Ola"], {
    newId: idSequence(880),
  });
  const occupied = await observeQuickSlot(store, "ocenomat");
  const names = ["Nowa"];
  const preview = previewPreserveUnderName(occupied, "Koło", names, { newId: idSequence(890) });
  await nameQuickGroup(store, occupied.group!, "Inna nazwa");
  const conflict = await rejectionOf(() => commitPreview(store, preview));
  assert.ok(conflict instanceof ctx.storage.GuardConflictError);
  assert.deepEqual(names, ["Nowa"]);
  const oldGroup = await observeGroup(store, created.groupId);
  assert.equal(oldGroup.scope.value.scope, "named");
  assert.equal(oldGroup.name.value.name, "Inna nazwa");
  assert.equal(await store.read(scopeRef(preview.newList.groupId)), undefined);
  assert.equal((await store.read(quickRef("ocenomat")))?.value.groupId, null);
});

test("preserving under a name ignores concurrent old-group order and session edits", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const slot = await observeQuickSlot(store, "losik");
  const created = await createQuickList(store, slot, ["Ola", "Ania"], {
    newId: idSequence(910),
  });
  const first = created.participantIds[0]!;
  const second = created.participantIds[1]!;
  const occupied = await observeQuickSlot(store, "losik");
  const preview = previewPreserveUnderName(occupied, "Koło", ["Nowa"], {
    newId: idSequence(920),
  });
  const beforeChanges = await observeGroup(store, created.groupId);
  assert.ok(await setAbsent(store, beforeChanges, [first], true));
  const afterAbsence = await observeGroup(store, created.groupId);
  const reorderDraft = createRosterDraft(store, afterAbsence);
  reorderDraft.reorder([second, first]);
  assert.equal((await reorderDraft.save()).changed, true);

  await commitPreview(store, preview);
  const preserved = await observeGroup(store, created.groupId);
  assert.equal(preserved.scope.value.scope, "named");
  assert.equal(preserved.name.value.name, "Koło");
  assert.deepEqual(preserved.order.value.participantIds, [second, first]);
  assert.deepEqual(preserved.session.value.absentIds, [first]);
  const newQuick = await observeGroup(store, preview.newList.groupId);
  assert.deepEqual(newQuick.membership.value.participantIds, [uuid(921)]);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, preview.newList.groupId);
});
