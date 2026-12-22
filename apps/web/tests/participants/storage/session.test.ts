import test from "node:test";
import assert from "node:assert/strict";
import { putValueFor } from "../../../src/classroom/records.ts";
import { planAttendance } from "../../../src/app/participant-store.ts";
import {
  addGuest,
  commitPreview,
  eligibleOrderedParticipants,
  observeGroup,
  previewNewLesson,
  promoteGuest,
  removeGuest,
  renameParticipant,
  setAbsent,
  setFilteredAbsent,
} from "../../../src/features/participants/index.ts";
import { createTestContext, rejectionOf } from "../../support/storage/store.ts";
import { uuid } from "../../support/records.ts";
import { idSequence, seedGroup, setDraw } from "../../support/storage/participants.ts";

for (const drawn of [false, true]) {
  test(`attendance guards an ${drawn ? "unchanged" : "empty"} outcome while a rename stays independent`, async (t) => {
    const ctx = createTestContext(t);
    const { store } = await ctx.open();
    const other = await ctx.open();
    const [groupId, ada, borys] = [uuid(250), uuid(251), uuid(252)];
    await seedGroup(store, {
      groupId,
      members: [
        { id: ada, displayName: "Ada", label: 1 },
        { id: borys, displayName: "Borys", label: 2 },
      ],
    });
    const draw = { status: "realized" as const, winnerId: borys, queue: [], noRepeat: 1 };
    if (drawn) await setDraw(store, groupId, draw);
    const opened = await observeGroup(store, groupId);
    await setDraw(other.store, groupId, { ...draw, queue: [ada] });
    const plan = await planAttendance(store, opened, new Set([borys]), []);
    assert.ok(plan.guards.some(({ target }) => target.kind === "division"));
    await assert.rejects(commitPreview(store, plan), ctx.storage.GuardConflictError);
    await renameParticipant(store, opened, ada, "Alicja");
    const saved = await observeGroup(store, groupId);
    assert.deepEqual(saved.session.value.absentIds, []);
    assert.equal(saved.profiles.get(ada)?.value.displayName, "Alicja");
    assert.equal(saved.draw.value.status, "realized");
    assert.deepEqual(saved.draw.value.queue, [ada]);
  });
}

test("sets bulk and filtered attendance for members only without touching draw or labels", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(100);
  const olaOne = uuid(101);
  const olaTwo = uuid(102);
  const ania = uuid(103);
  const guest = uuid(104);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
      { id: ania, displayName: "Ania", label: 3 },
    ],
    guests: [{ id: guest, displayName: "Gość", label: 4 }],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guest,
    queue: [ania],
    noRepeat: 7,
  });
  const initial = await observeGroup(store, groupId);
  const drawVersion = initial.draw.version;

  const first = await setAbsent(store, initial, [olaOne], true);
  assert.ok(first);
  const afterFirst = await observeGroup(store, groupId);
  assert.deepEqual(afterFirst.session.value.absentIds, [olaOne]);
  assert.equal(afterFirst.draw.version, drawVersion);
  assert.equal(afterFirst.profiles.get(olaOne)?.value.label, 1);

  const bulk = await setFilteredAbsent(store, afterFirst, "ola", true);
  assert.ok(bulk);
  const afterBulk = await observeGroup(store, groupId);
  assert.deepEqual(afterBulk.session.value.absentIds, [olaOne, olaTwo]);
  assert.deepEqual(
    eligibleOrderedParticipants(afterBulk).map((person) => person.participantId),
    [ania, guest],
  );
  assert.deepEqual(
    [olaOne, olaTwo, ania].map((id) => afterBulk.profiles.get(id)?.value.label),
    [1, 2, 3],
  );
  assert.equal(afterBulk.draw.version, drawVersion);
  assert.equal(afterBulk.session.value.guestIds[0], guest);

  const revisionBefore = await store.getRevision();
  assert.equal(await setAbsent(store, afterBulk, [olaOne], true), null);
  assert.equal(await setFilteredAbsent(store, afterBulk, "nikt", true), null);
  assert.equal(await store.getRevision(), revisionBefore);

  const guestAbsence = await rejectionOf(() => setAbsent(store, afterBulk, [guest], true));
  assert.ok(guestAbsence instanceof ctx.storage.ValidationError);
  assert.equal(await store.getRevision(), revisionBefore);

  const cleared = await setFilteredAbsent(store, afterBulk, "OLA", false);
  assert.ok(cleared);
  const afterClear = await observeGroup(store, groupId);
  assert.deepEqual(afterClear.session.value.absentIds, []);
  assert.equal(afterClear.draw.version, drawVersion);
  assert.deepEqual(afterClear.draw.value, initial.draw.value);
});

test("adds guests, captures draw-referenced guest removal and promotes guests in place", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(120);
  const olaOne = uuid(121);
  const olaTwo = uuid(122);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
    ],
    absentIds: [olaOne],
  });
  const initial = await observeGroup(store, groupId);
  const added = await addGuest(store, initial, "Gość", {
    newId: idSequence(300),
  });
  assert.equal(added.participantId, uuid(300));
  const withGuest = await observeGroup(store, groupId);
  assert.deepEqual(withGuest.session.value, {
    absentIds: [olaOne],
    guestIds: [added.participantId],
  });
  assert.deepEqual(withGuest.profiles.get(added.participantId)?.value, {
    displayName: "Gość",
    label: 3,
    guest: true,
  });
  assert.deepEqual(
    eligibleOrderedParticipants(withGuest).map((person) => person.participantId),
    [olaTwo, added.participantId],
  );

  await setDraw(store, groupId, {
    status: "realized",
    winnerId: added.participantId,
    queue: [olaTwo],
    noRepeat: 3,
  });
  const drawBeforeRemoval = await observeGroup(store, groupId);
  await removeGuest(store, drawBeforeRemoval, added.participantId);
  const afterRemoval = await observeGroup(store, groupId);
  assert.deepEqual(afterRemoval.session.value.guestIds, []);
  assert.equal(afterRemoval.profiles.has(added.participantId), false);
  assert.deepEqual(afterRemoval.draw.value, {
    status: "realized",
    winnerId: added.participantId,
    queue: [olaTwo],
    noRepeat: 3,
    captured: [
      {
        participantId: added.participantId,
        displayName: "Gość",
        label: 3,
      },
    ],
  });

  const second = await addGuest(store, afterRemoval, "Nowy Gość", {
    newId: idSequence(320),
  });
  const withSecond = await observeGroup(store, groupId);
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: second.participantId,
    queue: [olaTwo],
    noRepeat: 4,
  });
  const beforePromotion = await observeGroup(store, groupId);
  const promotionDraw = beforePromotion.draw;
  const promoted = await promoteGuest(store, beforePromotion, second.participantId);
  assert.ok(promoted);
  const afterPromotion = await observeGroup(store, groupId);
  assert.deepEqual(afterPromotion.session.value, {
    absentIds: [olaOne],
    guestIds: [],
  });
  assert.deepEqual(afterPromotion.membership.value.participantIds, [
    olaOne,
    olaTwo,
    second.participantId,
  ]);
  assert.deepEqual(afterPromotion.order.value.participantIds, [
    olaOne,
    olaTwo,
    second.participantId,
  ]);
  assert.deepEqual(afterPromotion.profiles.get(second.participantId)?.value, {
    displayName: "Nowy Gość",
    label: 3,
    guest: false,
  });
  assert.equal(afterPromotion.draw.version, promotionDraw.version);
  assert.deepEqual(afterPromotion.draw.value, promotionDraw.value);
  assert.deepEqual(withSecond.profiles.get(olaTwo)?.value.label, 2);
});

test("nowa lekcja clears absences and guests, keeps promoted guests and preserves draw progress and labels", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(140);
  const olaOne = uuid(141);
  const olaTwo = uuid(142);
  const guestOne = uuid(143);
  const guestTwo = uuid(144);
  const guestThree = uuid(145);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
    ],
    guests: [
      { id: guestOne, displayName: "Gość 1", label: 3 },
      { id: guestTwo, displayName: "Gość 2", label: 4 },
      { id: guestThree, displayName: "Gość 3", label: 5 },
    ],
    absentIds: [olaOne],
  });
  const seeded = await observeGroup(store, groupId);
  await promoteGuest(store, seeded, guestThree);
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guestOne,
    queue: [guestTwo, olaTwo],
    noRepeat: 2,
    drawnIds: [guestOne, olaTwo],
  });
  const beforeCapture = await observeGroup(store, groupId);
  await removeGuest(store, beforeCapture, guestOne);
  const withCapture = await observeGroup(store, groupId);
  const drawBeforeLesson = withCapture.draw;
  const revisionBefore = await store.getRevision();

  const preview = await previewNewLesson(store, groupId);
  assert.equal(preview.restoredCount, 1);
  assert.equal(preview.removedGuestCount, 1);
  assert.deepEqual(preview.removedGuestIds, [guestTwo]);
  assert.deepEqual(
    preview.restoredMembers.map((person) => [person.participantId, person.displayName]),
    [[olaOne, "Ola"]],
  );
  assert.deepEqual(
    preview.removedGuests.map((person) => [person.participantId, person.displayName, person.label]),
    [[guestTwo, "Gość 2", 4]],
  );
  assert.deepEqual(preview.draw, drawBeforeLesson.value);
  assert.equal(await store.getRevision(), revisionBefore);

  const changes = preview.changes.map((change) => {
    if (change.op !== "put" || change.target.kind !== "draw") return change;
    const draw = putValueFor<"draw">(change);
    assert.equal(draw.status, "realized");
    return {
      op: change.op,
      expected: change.expected,
      target: change.target,
      value: { ...draw, drawnIds: [guestOne, guestThree] },
    };
  });
  await assert.rejects(commitPreview(store, { ...preview, changes }), /preserve the realized draw/);

  const commit = await commitPreview(store, preview);
  assert.ok(commit);
  const afterLesson = await observeGroup(store, groupId);
  assert.deepEqual(afterLesson.session.value, { absentIds: [], guestIds: [] });
  assert.deepEqual(afterLesson.membership.value.participantIds, [olaOne, olaTwo, guestThree]);
  assert.deepEqual(afterLesson.order.value.participantIds, [olaOne, olaTwo, guestThree]);
  assert.deepEqual(
    [olaOne, olaTwo, guestThree].map((id) => afterLesson.profiles.get(id)?.value.label),
    [1, 2, 5],
  );
  assert.equal(afterLesson.profiles.has(guestTwo), false);
  assert.equal(afterLesson.profiles.get(guestThree)?.value.guest, false);
  assert.deepEqual(afterLesson.draw.value, {
    status: "realized",
    winnerId: guestOne,
    queue: [guestTwo, olaTwo, olaOne, guestThree],
    noRepeat: 2,
    drawnIds: [guestOne, olaTwo],
    captured: [
      { participantId: guestOne, displayName: "Gość 1", label: 3 },
      { participantId: guestTwo, displayName: "Gość 2", label: 4 },
    ],
  });
  assert.notEqual(afterLesson.draw.version, drawBeforeLesson.version);
  assert.deepEqual(
    eligibleOrderedParticipants(afterLesson).map((person) => person.participantId),
    [olaOne, olaTwo, guestThree],
  );

  const emptyGroup = uuid(150);
  await seedGroup(store, {
    groupId: emptyGroup,
    members: [{ id: uuid(151), displayName: "Kasia", label: 1 }],
  });
  const emptyPreview = await previewNewLesson(store, emptyGroup);
  assert.equal(emptyPreview.restoredCount, 0);
  assert.equal(emptyPreview.removedGuestCount, 0);
  assert.deepEqual(emptyPreview.changes, []);
  const revision = await store.getRevision();
  assert.equal(await commitPreview(store, emptyPreview), null);
  assert.equal(await store.getRevision(), revision);
});
