import test from "node:test";
import assert from "node:assert/strict";
import type { TimerRecord } from "../../../src/storage/index.ts";
import { initialTimerValue, timerRef } from "../../../src/storage/index.ts";
import {
  addGuest,
  archiveGroup,
  commitPreview,
  createClassGroup,
  createNamedGroup,
  createQuickList,
  createRosterDraft,
  setAbsent,
  discoverToolGroups,
  observeGroup,
  observeQuickSlot,
  previewDeleteGroup,
  renameGroup,
  restoreGroup,
} from "../../../src/features/participants/index.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";
import {
  drawRef,
  membershipRef,
  nameRef,
  occupancyRef,
  orderRef,
  playRef,
  profileRef,
  quickRef,
  scheduleRef,
  scoreRef,
  scopeRef,
  sessionRef,
  tournamentInitChanges,
  tournamentScoreGuards,
  scoreValue,
  uuid,
} from "../../support/records.ts";
import { idSequence, seedGroup, setDraw } from "../../support/storage/participants.ts";

test("promotion guards the reviewed roster and cleans up only removed pupils' absences", async (t) => {
  const { open, storage } = createTestContext(t);
  const { store } = await open();
  const { groupId, participantIds } = await createQuickList(
    store,
    await observeQuickSlot(store, "losik"),
    ["Ola", "Jan", "Maja"],
  );
  const read = () => store.readGroup(groupId);
  await setAbsent(store, await read(), participantIds.slice(0, 2), true);
  const stale = createRosterDraft(store, await read());
  const other = createRosterDraft(store, await read());
  other.addName("Ewa");
  await other.save();
  await assert.rejects(stale.save("7B"), storage.GuardConflictError);
  assert.equal((await read()).scope.value.scope, "quick");
  const draft = createRosterDraft(store, await read());
  draft.removeParticipant(participantIds[0]!);
  await draft.save("7B");
  const saved = await read();
  assert.equal(saved.scope.value.scope, "class");
  assert.deepEqual(saved.session.value.absentIds, [participantIds[1]]);
  assert.equal((await observeQuickSlot(store, "losik")).group, null);
});

test("discovers only active classes, tool lists and one quick list per tool without writing", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  assert.deepEqual(await discoverToolGroups(store, "losik"), {
    classes: [],
    named: [],
    quick: null,
    archived: [],
  });
  assert.equal(await store.getRevision(), 0);
  assert.deepEqual(await store.listDirectory(), []);

  const classB = uuid(500);
  const classC = uuid(501);
  const namedLosik = uuid(502);
  const namedSklady = uuid(503);
  const archivedNamed = uuid(504);
  await seedGroup(store, {
    groupId: classB,
    name: "7B",
    members: [{ id: uuid(510), displayName: "Ola", label: 1 }],
  });
  await seedGroup(store, {
    groupId: classC,
    name: "7C",
    members: [{ id: uuid(511), displayName: "Kasia", label: 1 }],
  });
  await seedGroup(store, {
    groupId: namedLosik,
    scope: { scope: "named", tool: "losik" },
    name: "Koło",
    members: [{ id: uuid(512), displayName: "Ania", label: 1 }],
  });
  await seedGroup(store, {
    groupId: namedSklady,
    scope: { scope: "named", tool: "sklady" },
    name: "Koło",
    members: [{ id: uuid(513), displayName: "Ewa", label: 1 }],
  });
  await seedGroup(store, {
    groupId: archivedNamed,
    scope: { scope: "named", tool: "losik" },
    name: "Stara",
    members: [{ id: uuid(514), displayName: "Iga", label: 1 }],
  });
  const archivedClass = await observeGroup(store, classC);
  await archiveGroup(store, archivedClass);
  const archivedLosik = await observeGroup(store, archivedNamed);
  await archiveGroup(store, archivedLosik);

  const losikSlot = await observeQuickSlot(store, "losik");
  const losikQuick = await createQuickList(store, losikSlot, ["Ola"], { newId: idSequence(520) });
  const skladySlot = await observeQuickSlot(store, "sklady");
  const skladyQuick = await createQuickList(store, skladySlot, ["Kasia"], {
    newId: idSequence(530),
  });
  const revisionBefore = await store.getRevision();

  const losik = await discoverToolGroups(store, "losik");
  assert.deepEqual(
    losik.classes.map((entry) => entry.groupId),
    [classB],
  );
  assert.deepEqual(
    losik.named.map((entry) => entry.groupId),
    [namedLosik],
  );
  assert.equal(losik.quick?.groupId, losikQuick.groupId);
  assert.deepEqual(
    losik.archived.map((entry) => entry.groupId).sort(),
    [archivedNamed, classC].sort(),
  );
  const sklady = await discoverToolGroups(store, "sklady");
  assert.deepEqual(
    sklady.classes.map((entry) => entry.groupId),
    [classB],
  );
  assert.deepEqual(
    sklady.named.map((entry) => entry.groupId),
    [namedSklady],
  );
  assert.equal(sklady.quick?.groupId, skladyQuick.groupId);
  assert.deepEqual(
    sklady.archived.map((entry) => entry.groupId),
    [classC],
  );
  const gramy = await discoverToolGroups(store, "gramy");
  assert.deepEqual(
    gramy.classes.map((entry) => entry.groupId),
    [classB],
  );
  assert.deepEqual(gramy.named, []);
  assert.equal(gramy.quick, null);
  assert.deepEqual(
    gramy.archived.map((entry) => entry.groupId),
    [classC],
  );
  assert.equal(await store.getRevision(), revisionBefore);
});

test("archive and restore hide and show a group while preserving state, Cyk and started games", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(550);
  const member = uuid(551);
  const guest = uuid(552);
  await seedGroup(store, {
    groupId,
    name: "7B",
    members: [{ id: member, displayName: "Ola", label: 1 }],
    guests: [{ id: guest, displayName: "Gość", label: 2 }],
    absentIds: [member],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guest,
    queue: [],
    noRepeat: 2,
  });

  const timer = await store.read(timerRef());
  assert.ok(timer);
  const running: TimerRecord = {
    status: "running",
    settings: timer.value.settings,
    phase: "work",
    round: 1,
    deadlineMs: 1_000_000,
  };
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: [{ op: "put", target: timerRef(), expected: timer.version, value: running }],
  });
  const tournamentId = uuid(560);
  const matchId = uuid(561);
  const initialized = await store.transact({
    fence: store.fence,
    guards: [],
    changes: tournamentInitChanges(tournamentId, matchId),
  });
  const initToken = commitToken(initialized);
  const scored = await store.transact({
    fence: store.fence,
    guards: tournamentScoreGuards(tournamentId, initToken),
    changes: [
      {
        op: "put",
        target: scoreRef(tournamentId, matchId),
        expected: initToken,
        value: scoreValue(2, 1),
      },
    ],
  });
  const scoreToken = commitToken(scored);
  const play = await store.read(playRef(tournamentId));
  assert.ok(play);
  await store.transact({
    fence: store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: playRef(tournamentId),
        expected: play.version,
        value: { state: "started" },
      },
    ],
  });
  const externalBefore = {
    timer: await store.read(timerRef()),
    play: await store.read(playRef(tournamentId)),
    schedule: await store.read(scheduleRef(tournamentId)),
    occupancy: await store.read(occupancyRef(tournamentId)),
    score: await store.read(scoreRef(tournamentId, matchId)),
  };
  assert.equal(externalBefore.score?.version, scoreToken);

  const snapshot = await observeGroup(store, groupId);
  await archiveGroup(store, snapshot);
  const archived = await observeGroup(store, groupId);
  assert.equal(archived.lifecycle.value.state, "archived");
  assert.equal(archived.draw.version, snapshot.draw.version);
  assert.equal(archived.session.version, snapshot.session.version);
  assert.equal(archived.profiles.get(member)?.version, snapshot.profiles.get(member)?.version);
  assert.deepEqual(await store.read(timerRef()), externalBefore.timer);
  assert.deepEqual(await store.read(playRef(tournamentId)), externalBefore.play);
  assert.deepEqual(await store.read(scheduleRef(tournamentId)), externalBefore.schedule);
  assert.deepEqual(await store.read(occupancyRef(tournamentId)), externalBefore.occupancy);
  assert.deepEqual(await store.read(scoreRef(tournamentId, matchId)), externalBefore.score);
  assert.equal((await discoverToolGroups(store, "losik")).classes.length, 0);
  assert.deepEqual(
    (await discoverToolGroups(store, "losik")).archived.map((entry) => entry.groupId),
    [groupId],
  );

  await restoreGroup(store, archived);
  const restored = await observeGroup(store, groupId);
  assert.equal(restored.lifecycle.value.state, "active");
  assert.equal(restored.draw.version, snapshot.draw.version);
  assert.deepEqual(restored.session.value, snapshot.session.value);
  assert.deepEqual(restored.draw.value, snapshot.draw.value);
  assert.deepEqual(
    (await discoverToolGroups(store, "losik")).classes.map((entry) => entry.groupId),
    [groupId],
  );
  assert.deepEqual(await store.read(timerRef()), externalBefore.timer);
  assert.deepEqual(await store.read(playRef(tournamentId)), externalBefore.play);
  assert.deepEqual(await store.read(scoreRef(tournamentId, matchId)), externalBefore.score);
});

test("deletes the exact reviewed group graph while preserving Cyk and started game records", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(600);
  const first = uuid(601);
  const second = uuid(602);
  const guest = uuid(603);
  await seedGroup(store, {
    groupId,
    name: "7B",
    members: [
      { id: first, displayName: "Ola", label: 1 },
      { id: second, displayName: "Ola", label: 2 },
    ],
    guests: [{ id: guest, displayName: "Gość", label: 3 }],
    absentIds: [first],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guest,
    queue: [second],
    noRepeat: 4,
  });
  const timer = await store.read(timerRef());
  assert.ok(timer);
  const tournamentId = uuid(610);
  const matchId = uuid(611);
  const initialized = await store.transact({
    fence: store.fence,
    guards: [],
    changes: tournamentInitChanges(tournamentId, matchId),
  });
  const token = commitToken(initialized);
  assert.equal(initialTimerValue().status, "stopped");
  const timerBefore = await store.read(timerRef());
  const playBefore = await store.read(playRef(tournamentId));
  const scheduleBefore = await store.read(scheduleRef(tournamentId));
  const occupancyBefore = await store.read(occupancyRef(tournamentId));
  const scoreBefore = await store.read(scoreRef(tournamentId, matchId));

  const snapshot = await observeGroup(store, groupId);
  const preview = await previewDeleteGroup(store, groupId);
  assert.equal(preview.groupId, groupId);
  assert.equal(preview.name, "7B");
  assert.equal(preview.scope, "class");
  assert.equal(preview.memberCount, 2);
  assert.equal(preview.guestCount, 1);
  assert.deepEqual(
    preview.members.map((person) => [
      person.participantId,
      person.displayName,
      person.label,
      person.absent,
    ]),
    [
      [first, "Ola", 1, true],
      [second, "Ola", 2, false],
    ],
  );
  assert.deepEqual(
    preview.guests.map((person) => [person.participantId, person.displayName, person.label]),
    [[guest, "Gość", 3]],
  );
  assert.deepEqual(preview.draw, {
    status: "realized",
    winnerId: guest,
    queue: [second],
    noRepeat: 4,
  });
  assert.deepEqual(preview.guards, []);
  const removedTargets = preview.changes.map((change) => change.target);
  assert.ok(removedTargets.some((target) => target.kind === "scope"));
  assert.ok(removedTargets.some((target) => target.kind === "lifecycle"));
  assert.ok(removedTargets.some((target) => target.kind === "name"));
  assert.ok(removedTargets.some((target) => target.kind === "membership"));
  assert.ok(removedTargets.some((target) => target.kind === "order"));
  assert.ok(removedTargets.some((target) => target.kind === "session"));
  assert.ok(removedTargets.some((target) => target.kind === "draw"));
  assert.deepEqual(
    preview.changes
      .filter((change) => change.target.kind === "profile")
      .map((change) => (change.target as { participantId: string }).participantId)
      .sort(),
    [first, second, guest].sort(),
  );
  assert.equal(preview.changes.find((change) => change.target.kind === "draw")?.op, "remove");
  assert.ok(
    preview.changes.every(
      (change) => change.op === "remove" || (change.op === "put" && change.target.kind === "quick"),
    ),
  );
  assert.equal(preview.changes.filter((change) => change.target.kind === "draw").length, 1);
  assert.equal(snapshot.draw.value.status, "realized");

  const deleted = await commitPreview(store, preview);
  assert.ok(deleted);
  for (const ref of [
    scopeRef(groupId),
    nameRef(groupId),
    membershipRef(groupId),
    orderRef(groupId),
    sessionRef(groupId),
    drawRef(groupId),
    profileRef(groupId, first),
    profileRef(groupId, second),
    profileRef(groupId, guest),
  ] as const) {
    assert.equal(await store.read(ref), undefined);
  }
  assert.deepEqual(await discoverToolGroups(store, "losik"), {
    classes: [],
    named: [],
    quick: null,
    archived: [],
  });
  assert.equal(token.length > 0, true);
  assert.deepEqual(await store.read(timerRef()), timerBefore);
  assert.deepEqual(await store.read(playRef(tournamentId)), playBefore);
  assert.deepEqual(await store.read(scheduleRef(tournamentId)), scheduleBefore);
  assert.deepEqual(await store.read(occupancyRef(tournamentId)), occupancyBefore);
  assert.deepEqual(await store.read(scoreRef(tournamentId, matchId)), scoreBefore);
  assert.equal(timerBefore?.value.status, "stopped");
});

test("a stale deletion preview fails without partial removal and refresh deletes the updated graph", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(650);
  const member = uuid(651);
  await seedGroup(store, {
    groupId,
    name: "7B",
    members: [{ id: member, displayName: "Ola", label: 1 }],
  });
  const preview = await previewDeleteGroup(store, groupId);
  const snapshot = await observeGroup(store, groupId);
  const added = await addGuest(store, snapshot, "Nowy Gość", {
    newId: idSequence(660),
  });
  const conflict = await rejectionOf(() => commitPreview(store, preview));
  assert.ok(conflict instanceof ctx.storage.GuardConflictError);
  const stillThere = await observeGroup(store, groupId);
  assert.deepEqual(stillThere.membership.value.participantIds, [member]);
  assert.deepEqual(stillThere.session.value.guestIds, [added.participantId]);
  assert.equal(stillThere.profiles.size, 2);

  const refreshed = await previewDeleteGroup(store, groupId);
  assert.equal(refreshed.memberCount, 1);
  assert.equal(refreshed.guestCount, 1);
  await commitPreview(store, refreshed);
  assert.equal(await store.read(scopeRef(groupId)), undefined);
  assert.equal(await store.read(profileRef(groupId, added.participantId)), undefined);
  assert.equal((await store.read(quickRef("losik")))?.value.groupId, null);
});

test("creates class and named groups directly and renames groups in place", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const createdClass = await createClassGroup(store, "  7D  ", ["Ola", "Ola"], {
    newId: idSequence(1000),
  });
  assert.equal(createdClass.groupId, uuid(1000));
  assert.deepEqual(createdClass.participantIds, [uuid(1001), uuid(1002)]);
  const classGroup = await observeGroup(store, createdClass.groupId);
  assert.equal(classGroup.scope.value.scope, "class");
  assert.equal(classGroup.scope.value.tool, null);
  assert.equal(classGroup.name.value.name, "7D");
  assert.deepEqual(classGroup.membership.value.participantIds, [uuid(1001), uuid(1002)]);
  assert.deepEqual(classGroup.order.value.participantIds, [uuid(1001), uuid(1002)]);
  assert.deepEqual(
    [uuid(1001), uuid(1002)].map((id) => [
      classGroup.profiles.get(id)?.value.displayName,
      classGroup.profiles.get(id)?.value.label,
      classGroup.profiles.get(id)?.value.guest,
    ]),
    [
      ["Ola", 1, false],
      ["Ola", 2, false],
    ],
  );
  assert.deepEqual(classGroup.session.value, { absentIds: [], guestIds: [] });
  assert.deepEqual(classGroup.draw.value, { status: "empty" });

  const createdNamed = await createNamedGroup(store, "sklady", "Koło", ["Kasia"], {
    newId: idSequence(1010),
  });
  assert.equal(createdNamed.groupId, uuid(1010));
  assert.deepEqual(createdNamed.participantIds, [uuid(1011)]);
  const namedGroup = await observeGroup(store, createdNamed.groupId);
  assert.equal(namedGroup.scope.value.scope, "named");
  assert.equal(namedGroup.scope.value.tool, "sklady");
  assert.equal(namedGroup.name.value.name, "Koło");
  assert.equal(namedGroup.profiles.get(uuid(1011))?.value.displayName, "Kasia");
  for (const tool of ["losik", "sklady", "gramy", "ocenomat"] as const) {
    const directory = await discoverToolGroups(store, tool);
    assert.ok(directory.classes.some((entry) => entry.groupId === createdClass.groupId));
    assert.equal(
      directory.named.some((entry) => entry.groupId === createdNamed.groupId),
      tool === "sklady",
    );
    assert.equal(directory.quick, null);
    assert.equal((await store.read(quickRef(tool)))?.value.groupId, null);
  }

  const beforeRename = await observeGroup(store, createdClass.groupId);
  await renameGroup(store, beforeRename, "  7E  ");
  const renamedClass = await observeGroup(store, createdClass.groupId);
  assert.equal(renamedClass.name.value.name, "7E");
  assert.equal(renamedClass.scope.version, beforeRename.scope.version);
  assert.equal(
    renamedClass.profiles.get(uuid(1001))?.version,
    beforeRename.profiles.get(uuid(1001))?.version,
  );
  assert.deepEqual(renamedClass.session.value, beforeRename.session.value);
  assert.equal(renamedClass.draw.version, beforeRename.draw.version);
  assert.ok(
    (await discoverToolGroups(store, "losik")).classes.some(
      (entry) => entry.groupId === createdClass.groupId && entry.name === "7E",
    ),
  );

  const beforeNamedRename = await observeGroup(store, createdNamed.groupId);
  await renameGroup(store, beforeNamedRename, "Nowe Koło");
  const renamedNamed = await observeGroup(store, createdNamed.groupId);
  assert.equal(renamedNamed.name.value.name, "Nowe Koło");
  assert.equal(renamedNamed.scope.version, beforeNamedRename.scope.version);
  assert.equal(
    renamedNamed.profiles.get(uuid(1011))?.version,
    beforeNamedRename.profiles.get(uuid(1011))?.version,
  );
  assert.ok(
    (await discoverToolGroups(store, "sklady")).named.some(
      (entry) => entry.groupId === createdNamed.groupId && entry.name === "Nowe Koło",
    ),
  );
});
