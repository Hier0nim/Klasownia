import test from "node:test";
import assert from "node:assert/strict";
import { round } from "../../../src/features/losik/round.ts";
import { observeGroup, setAbsent } from "../../../src/features/participants/index.ts";
import { transactGroupChanges } from "../../../src/features/participants/model.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { drawRef, drawValue, emptyDraw, uuid } from "../../support/records.ts";
import { seedGroup, setDraw } from "../../support/storage/participants.ts";

test("a stale draw or clear cannot replace a winner after the slot is reused", async (t) => {
  const { open, storage } = createTestContext(t);
  const { store } = await open();
  const groupId = uuid(10);
  await seedGroup(store, {
    groupId,
    members: [1, 2].map((label) => ({ id: uuid(label), label, displayName: "Ola" })),
  });
  const empty = await store.readGroup(groupId);
  const target = drawRef(groupId);
  await setDraw(store, groupId, drawValue(uuid(1)));
  const first = await store.readGroup(groupId);
  await setDraw(store, groupId, emptyDraw());
  await assert.rejects(
    transactGroupChanges(store, empty, [
      { op: "put", target, expected: empty.draw.version, value: drawValue(uuid(1)) },
    ]),
    storage.GuardConflictError,
  );
  await setDraw(store, groupId, drawValue(uuid(2)));
  await assert.rejects(
    transactGroupChanges(store, first, [
      { op: "put", target, expected: first.draw.version, value: emptyDraw() },
    ]),
    storage.GuardConflictError,
  );
  assert.equal(round(await store.readGroup(groupId)).winner, uuid(2));
});

test("Losik guards eligibility, remembers returning pupils and replaces the same draw 50 times", async (t) => {
  const ctx = createTestContext(t);
  const { store } = await ctx.open({ kind: "unpaired" });
  const groupId = uuid(800);
  const target = drawRef(groupId);
  await seedGroup(store, {
    groupId,
    members: [1, 2].map((label) => ({ id: uuid(label), label, displayName: "Ola" })),
  });
  const read = () => observeGroup(store, groupId);
  const base = await read();
  const proposed = round(base).pick(false);
  await setAbsent(store, base, [uuid(1)], true);
  await assert.rejects(
    transactGroupChanges(store, base, [
      {
        op: "put",
        target,
        value: proposed,
        expected: base.draw.version,
      },
    ]),
    ctx.storage.GuardConflictError,
  );
  for (let i = 0; i < 50; i++) {
    const snap = await read();
    const value = round(snap).pick(true);
    await transactGroupChanges(store, snap, [
      {
        op: "put",
        target,
        value,
        expected: snap.draw.version,
      },
    ]);
  }
  const saved = await read();
  assert.equal((await store.list({ kind: "draw", groupId })).length, 1);
  assert.deepEqual(saved.draw.value, {
    status: "realized",
    winnerId: uuid(2),
    queue: [],
    drawnIds: [uuid(2)],
    noRepeat: 1,
  });
  await setAbsent(store, saved, [uuid(2)], true);
  assert.deepEqual(round(await read()).remaining, []);
  await setAbsent(store, await read(), [uuid(1), uuid(2)], false);
  assert.deepEqual(round(await read()).remaining, [uuid(1)]);
});
