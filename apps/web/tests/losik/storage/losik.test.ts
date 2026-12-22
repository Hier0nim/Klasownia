import test from "node:test";
import assert from "node:assert/strict";
import { decodeDraw, encodeDraw } from "../../../src/app/group-work.ts";
import { planAttendance, sessionRoster } from "../../../src/app/participant-store.ts";
import {
  commitPreview,
  observeGroup,
  setAbsent,
} from "../../../src/features/participants/index.ts";
import { transactGroupChanges } from "../../../src/features/participants/model.ts";
import { pickStudent } from "../../../src/features/losik/turns.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { drawRef, drawValue, emptyDraw, uuid } from "../../support/records.ts";
import { seedGroup, setDraw } from "../../support/storage/participants.ts";

function presentStudents(group: Awaited<ReturnType<typeof observeGroup>>) {
  const roster = sessionRoster(group);
  return roster.students.filter((person) => !roster.excluded.includes(person.id));
}

test("returning pupils join the back of the saved queue without repeating served turns", async (t) => {
  const { store } = await createTestContext(t).open();
  const groupId = uuid(10);
  const [a, b, c, d] = [uuid(1), uuid(2), uuid(3), uuid(4)] as const;
  await seedGroup(store, {
    groupId,
    members: [a, b, c, d].map((id, i) => ({ id, label: i + 1, displayName: "Ola" })),
  });
  await setDraw(store, groupId, {
    status: "realized",
    mode: "queue",
    winnerId: a,
    queue: [a, b, c],
    served: [d],
    noRepeat: 1,
    drawnIds: [a],
  });
  for (const ids of [[c], [b, c, d], [a, b, c, d]]) {
    const plan = await planAttendance(store, await store.readGroup(groupId), new Set(ids), []);
    await commitPreview(store, plan);
  }
  const picker = decodeDraw(await store.readGroup(groupId));
  assert.deepEqual(picker.queue, [c, b, a]);
  assert.equal(picker.current, "");
  assert.deepEqual(picker.served, [d]);
  assert.deepEqual(picker.drawn, [a]);
});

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
  assert.equal(decodeDraw(await store.readGroup(groupId)).current, uuid(2));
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
  const proposedPicker = decodeDraw(base);
  pickStudent(proposedPicker, presentStudents(base));
  const proposed = encodeDraw(proposedPicker);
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
    const picker = decodeDraw(snap);
    pickStudent(picker, presentStudents(snap));
    const value = encodeDraw(picker);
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
    mode: "single",
    winnerId: uuid(2),
    queue: [],
    served: [],
    drawnIds: [uuid(2)],
    noRepeat: 1,
  });
  await setAbsent(store, saved, [uuid(2)], true);
  const hidden = decodeDraw(await read());
  assert.equal(hidden.current, "");
  assert.deepEqual(hidden.drawn, [uuid(2)]);
  await setAbsent(store, await read(), [uuid(1), uuid(2)], false);
  const restored = await read();
  const decoded = decodeDraw(restored);
  assert.deepEqual(decoded.drawn, [uuid(2)]);
  assert.deepEqual(
    presentStudents(restored)
      .filter((person) => !decoded.drawn.includes(person.id))
      .map((person) => person.id),
    [uuid(1)],
  );
});
