import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveGroup,
  createQuickList,
  observeGroup,
  observeQuickSlot,
  removeGuest,
} from "../../../src/features/participants/index.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { installIdbFaultInjector, installIdbSpy } from "../../support/storage/indexed-db.ts";
import { uuid } from "../../support/records.ts";
import { seedGroup, setDraw } from "../../support/storage/participants.ts";

const groupId = uuid(100);
const members = [
  { id: uuid(101), displayName: "Ola", label: 1 },
  { id: uuid(102), displayName: "Ola", label: 2 },
];

test("restore rejects the initial generation as a batch ID and permits retry", async (t) => {
  const ctx = createTestContext(t);
  const generation = uuid(201);
  let batchId = generation;
  const target = await ctx.open({ kind: "unpaired" }, { generation, newId: () => batchId });
  const preview = target.previewBackup(await target.exportBackup());
  await assert.rejects(preview.restore(), /generation UUID/);
  assert.equal(await target.store.getRevision(), 0);
  batchId = uuid(202);
  await preview.restore();
  assert.equal(await target.store.getRevision(), 1);
});

test("closing during the final restore request rolls back every imported row", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(200) });
  await seedGroup(source.store, { groupId, members });
  const target = await ctx.open();
  const before = await target.exportBackup();
  const preview = target.previewBackup(await source.exportBackup());
  const spy = installIdbSpy((call) => {
    if (call.store === "meta" && call.method === "put") target.close();
  });
  try {
    await assert.rejects(preview.restore(), { name: "StoreClosedError" });
    assert.ok(spy.calls.some((call) => call.store === "meta" && call.method === "put"));
  } finally {
    spy.restore();
  }
  const reopened = await ctx.open();
  assert.equal(await reopened.store.getRevision(), 0);
  assert.equal(await reopened.exportBackup(), before);
});

test("portable data preserves archived draws, removed guests and quick lists without delivery metadata", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(200) });
  const { store } = source;
  const guest = { id: uuid(103), displayName: "Jan", label: 3 };
  await seedGroup(store, { groupId, members, guests: [guest], absentIds: [uuid(102)] });
  await setDraw(store, groupId, {
    status: "realized",
    winnerId: guest.id,
    drawnIds: [guest.id],
    queue: [uuid(101)],
    noRepeat: 1,
  });
  await removeGuest(store, await observeGroup(store, groupId), guest.id);
  await archiveGroup(store, await observeGroup(store, groupId));
  const quick = await createQuickList(store, await observeQuickSlot(store, "losik"), ["Ala"]);
  const text = await source.exportBackup();
  assert.ok((await source.listPending()).length > 0);
  assert.ok(!text.includes(uuid(200)));
  assert.ok(!text.includes((await observeGroup(store, groupId)).draw.version));
  assert.doesNotMatch(text, /generation|pending|batchId|revision|device|theme|recoveries/);
  assert.throws(() => source.previewBackup(text));
  const target = await ctx.open();
  const preview = target.previewBackup(text);
  assert.equal(preview.groups, 2);
  assert.equal(preview.people, 3);
  assert.equal(await target.store.getRevision(), 0);
  await preview.restore();
  const restored = await observeGroup(target.store, groupId);
  assert.equal(restored.lifecycle.value.state, "archived");
  assert.deepEqual(restored.session.value.absentIds, [uuid(102)]);
  assert.deepEqual(restored.draw.value, (await observeGroup(store, groupId)).draw.value);
  assert.equal((await observeQuickSlot(target.store, "losik")).group?.groupId, quick.groupId);
  assert.deepEqual(await target.listPending(), []);
  assert.equal(await target.exportBackup(), text);
  await assert.rejects(preview.restore());
});

test("restore rechecks an empty destination after another handle writes", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(300) });
  await seedGroup(source.store, { groupId, members });
  const target = await ctx.open();
  const text = await source.exportBackup();
  assert.throws(() => target.previewBackup("{"));
  assert.equal(await target.store.getRevision(), 0);
  const preview = target.previewBackup(text);
  const other = await ctx.open();
  await seedGroup(other.store, { groupId: uuid(500), members });
  await assert.rejects(preview.restore());
  assert.deepEqual(
    (await target.store.listDirectory()).map((g) => g.groupId),
    [uuid(500)],
  );
});

test("quota failure at the final revision rolls back the file and allows retry", async (t) => {
  const ctx = createTestContext(t);
  const fault = installIdbFaultInjector();
  try {
    const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(300) });
    await seedGroup(source.store, { groupId, members });
    const target = await ctx.open();
    const before = await target.exportBackup();
    const preview = target.previewBackup(await source.exportBackup());
    fault.setFailure({
      store: "meta",
      method: "put",
      error: new DOMException("Full", "QuotaExceededError"),
    });
    await assert.rejects(preview.restore(), { name: "QuotaExceededError" });
    fault.setFailure(null);
    assert.equal(await target.exportBackup(), before);
    assert.equal(await target.store.getRevision(), 0);
    await preview.restore();
    assert.equal(await (await ctx.open()).exportBackup(), await source.exportBackup());
  } finally {
    fault.restore();
  }
});
