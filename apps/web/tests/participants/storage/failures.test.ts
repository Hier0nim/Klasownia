// The participants entry point loads Dexie before createTestContext runs.
import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  addGuest,
  commitPreview,
  createQuickList,
  observeGroup,
  observeQuickSlot,
  previewDeleteGroup,
  previewNewLesson,
  previewReplaceQuickList,
  setAbsent,
} from "../../../src/features/participants/index.ts";
import type { QuickSlotSnapshot } from "../../../src/storage/index.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";
import { collectSubscription } from "../../support/storage/subscriptions.ts";
import { drawRef, profileRef, quickRef, scopeRef, uuid } from "../../support/records.ts";
import { installIdbFaultInjector, installIdbSpy } from "../../support/storage/indexed-db.ts";
import { idSequence, seedGroup, setDraw } from "../../support/storage/participants.ts";

test("competing attendance and Nowa lekcja previews conflict without partial changes", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;
  const groupId = uuid(900);
  const olaOne = uuid(901);
  const olaTwo = uuid(902);
  const guest = uuid(903);
  await seedGroup(store, {
    groupId,
    members: [
      { id: olaOne, displayName: "Ola", label: 1 },
      { id: olaTwo, displayName: "Ola", label: 2 },
    ],
    guests: [{ id: guest, displayName: "Gość", label: 3 }],
  });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guest,
    queue: [olaTwo],
    noRepeat: 4,
  });
  const shared = await observeGroup(store, groupId);
  assert.ok(await setAbsent(store, shared, [olaOne], true));
  const staleAttendance = await rejectionOf(() => setAbsent(store, shared, [olaTwo], true));
  assert.ok(staleAttendance instanceof ctx.storage.GuardConflictError);
  const afterFirstAttendance = await observeGroup(store, groupId);
  assert.deepEqual(afterFirstAttendance.session.value.absentIds, [olaOne]);

  const preview = await previewNewLesson(store, groupId);
  assert.equal(preview.restoredCount, 1);
  assert.equal(preview.removedGuestCount, 1);
  const concurrentPreview = await previewNewLesson(store, groupId);
  const concurrentRevision = await store.getRevision();
  assert.ok(await commitPreview(store, preview));
  const staleLesson = await rejectionOf(() => commitPreview(store, concurrentPreview));
  assert.ok(staleLesson instanceof ctx.storage.GuardConflictError);
  assert.equal((await store.getRevision()) > concurrentRevision, true);
  const afterLesson = await observeGroup(store, groupId);
  assert.deepEqual(afterLesson.session.value, { absentIds: [], guestIds: [] });
  assert.equal(afterLesson.profiles.has(guest), false);
  assert.deepEqual(afterLesson.draw.value, {
    status: "realized",
    winnerId: guest,
    queue: [olaTwo, olaOne],
    noRepeat: 4,
    captured: [{ participantId: guest, displayName: "Gość", label: 3 }],
  });
  assert.deepEqual(
    [olaOne, olaTwo].map((id) => afterLesson.profiles.get(id)?.value.label),
    [1, 2],
  );
});

test("a failed quick replacement write rolls back old/new groups, quick pointer and pending bytes", async (t) => {
  const ctx = createTestContext(t);
  const injector = installIdbFaultInjector();
  try {
    const admin = await ctx.open(
      { kind: "enrolled", workspaceId: uuid(1001) },
      { generation: uuid(1002) },
    );
    const store = admin.store;
    const slot = await observeQuickSlot(store, "losik");
    const created = await createQuickList(store, slot, ["Stara"], {
      newId: idSequence(950),
    });
    const oldSnapshot = await observeGroup(store, created.groupId);
    const occupied = await observeQuickSlot(store, "losik");
    const names = ["Nowa"];
    const preview = previewReplaceQuickList(occupied, names, {
      newId: idSequence(960),
    });
    const revisionBefore = await store.getRevision();
    const pendingBefore = await admin.listPending();
    const oldToken = oldSnapshot.membership.version;
    injector.setFailure({
      store: "quicks",
      method: "put",
      error: new Error("quota exceeded"),
    });
    const failed = await rejectionOf(() => commitPreview(store, preview));
    assert.match(String(failed), /quota exceeded/);
    assert.equal(await store.getRevision(), revisionBefore);
    assert.deepEqual(await admin.listPending(), pendingBefore);
    assert.deepEqual(names, ["Nowa"]);
    assert.equal((await store.read(quickRef("losik")))?.value.groupId, created.groupId);
    assert.equal((await store.read(scopeRef(created.groupId)))?.version, oldToken);
    assert.equal(await store.read(scopeRef(uuid(960))), undefined);
    assert.equal(await store.read(profileRef(uuid(960), uuid(961))), undefined);
    assert.equal((await store.read(drawRef(created.groupId)))?.value.status, "empty");

    injector.setFailure(null);
    const commit = await commitPreview(store, preview);
    assert.ok(commit);
    assert.equal(await store.getRevision(), revisionBefore + 1);
    assert.equal((await admin.listPending()).length, pendingBefore.length + 1);
    assert.equal((await store.read(quickRef("losik")))?.value.groupId, uuid(960));
    assert.equal((await store.read(scopeRef(uuid(960))))?.value.scope, "quick");
    assert.equal((await store.read(profileRef(uuid(960), uuid(961))))?.value.displayName, "Nowa");
    assert.equal(await store.read(scopeRef(created.groupId)), undefined);
    assert.equal(
      await store.read(profileRef(created.groupId, created.participantIds[0]!)),
      undefined,
    );
    assert.equal(commitToken(commit).length > 0, true);
  } finally {
    injector.restore();
  }
});

test("observeQuickSlot propagates a permanent read failure once without retrying", async (t) => {
  const ctx = createTestContext(t);
  const admin = await ctx.open({ kind: "unpaired" });
  const store = admin.store;

  const slot = await observeQuickSlot(store, "losik");
  await createQuickList(store, slot, ["Ola"], {
    newId: idSequence(970),
  });
  for (const table of ["quicks", "scopes"]) {
    const failure = new Error(`permanent ${table} read failure`);
    const spy = installIdbSpy((call) => {
      if (call.store === table && call.method === "get") throw failure;
    });
    try {
      assert.equal(await rejectionOf(() => observeQuickSlot(store, "losik")), failure);
      assert.equal(spy.calls.filter((call) => call.store === table).length, 1);
      assert.equal(new Set(spy.calls.map((call) => call.transaction)).size, 1);
    } finally {
      spy.restore();
    }
  }
});

test(
  "one live quick query follows replacement, roster changes and deletion across connections",
  { timeout: 5000 },
  async (t) => {
    const ctx = createTestContext(t);
    const admin = await ctx.open({ kind: "unpaired" });
    const store = admin.store;

    const firstSlot = await observeQuickSlot(store, "losik");
    const oldQuick = await createQuickList(store, firstSlot, ["Stara"], {
      newId: idSequence(980),
    });
    const occupied = await observeQuickSlot(store, "losik");
    const replacement = previewReplaceQuickList(occupied, ["Nowa"], {
      newId: idSequence(990),
    });
    const reader = (await ctx.open()).store;
    const events = collectSubscription<QuickSlotSnapshot>((listener, options) =>
      reader.subscribeQuickSlot("losik", listener, options),
    );
    const original = await events.waitFor(() => true);
    assert.equal(original.group?.groupId, oldQuick.groupId);
    await commitPreview(store, replacement);
    const replacedSlot = await events.waitFor((_, index) => index === 1);
    assert.equal(replacedSlot.group?.groupId, uuid(990));
    assert.equal(replacedSlot.quick.value.groupId, uuid(990));
    assert.deepEqual(replacedSlot.group?.membership.value.participantIds, [uuid(991)]);
    assert.equal(replacedSlot.group?.profiles.get(uuid(991))?.value.displayName, "Nowa");
    assert.equal(await store.read(scopeRef(oldQuick.groupId)), undefined);

    await createQuickList(store, await observeQuickSlot(store, "gramy"), ["Inna"]);
    await addGuest(store, await observeGroup(store, uuid(990)), "Gość", {
      newId: idSequence(1020),
    });
    const observed = await events.waitFor((_, index) => index === 2);
    assert.equal(observed.group?.groupId, uuid(990));
    assert.equal(observed.quick.value.groupId, uuid(990));
    assert.deepEqual(observed.group?.membership.value.participantIds, [uuid(991)]);
    assert.deepEqual(observed.group?.session.value.guestIds, [uuid(1020)]);
    assert.equal(observed.group?.profiles.get(uuid(1020))?.value.displayName, "Gość");
    await commitPreview(store, await previewDeleteGroup(store, uuid(990)));
    const emptySlot = await events.waitFor((_, index) => index === 3);
    assert.equal(emptySlot.group, null);
    assert.equal(emptySlot.quick.value.groupId, null);
    assert.equal(emptySlot.quick.version, (await store.read(quickRef("losik")))?.version);
    events.cleanup();
  },
);
