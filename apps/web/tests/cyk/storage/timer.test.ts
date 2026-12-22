import test from "node:test";
import assert from "node:assert/strict";
import type { TimerRecord } from "../../../src/storage/index.ts";
import { commitToken, createTestContext } from "../../support/storage/store.ts";
import { groupInitChanges, profileRef, uuid } from "../../support/records.ts";

test("the workspace has one timer with a version independent of class edits", async (t) => {
  const {
    open,
    storage: { timerRef, DEFAULT_TIMER_SETTINGS, GuardConflictError },
  } = createTestContext(t);
  const generation = uuid(1);
  const { store } = await open({ kind: "unpaired" }, { generation });
  const target = timerRef();
  const stopped = { status: "stopped", settings: DEFAULT_TIMER_SETTINGS } as const;
  assert.deepEqual(await store.list({ kind: "timer" }), [
    { kind: "timer", target, version: generation, value: stopped },
  ]);
  assert.equal(await store.getRevision(), 0);
  const group = await store.transact({
    fence: store.fence,
    guards: [],
    changes: groupInitChanges(uuid(2), uuid(3), "Ola"),
  });
  const write = (expected: string, value: TimerRecord) =>
    store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target, expected, value }],
    });
  await assert.rejects(write("absent", stopped), GuardConflictError);
  const running: TimerRecord = {
    status: "running",
    settings: DEFAULT_TIMER_SETTINGS,
    phase: "work",
    round: 1,
    deadlineMs: 10_000,
  };
  await write(generation, running);
  await assert.rejects(write(generation, stopped), GuardConflictError);
  assert.deepEqual((await store.read(target))?.value, running);
  assert.equal((await store.read(profileRef(uuid(2), uuid(3))))?.version, commitToken(group));
  assert.equal(await store.getRevision(), 2);
});

test("an enrolled timer queues one change per start, extension and sound toggle", async (t) => {
  const {
    open,
    storage: { timerRef },
  } = createTestContext(t);
  const generation = uuid(10);
  const admin = await open({ kind: "enrolled", workspaceId: uuid(11) }, { generation });
  const { store } = admin;
  const target = timerRef();
  const running: TimerRecord = {
    status: "running",
    settings: { mode: "interval", workMs: 60_000, restMs: 30_000, count: 2, sound: false },
    phase: "work",
    round: 1,
    deadlineMs: 500_000,
  };
  const extended = { ...running, deadlineMs: 560_000 };
  const soundOn = { ...extended, settings: { ...running.settings, sound: true } };
  let expected = generation;
  for (const value of [running, extended, soundOn]) {
    const result = await store.transact({
      fence: store.fence,
      guards: [],
      changes: [{ op: "put", target, expected, value }],
    });
    expected = commitToken(result);
    assert.deepEqual(result.changes, [{ op: "put", target, token: expected }]);
  }
  assert.deepEqual((await store.read(target))?.value, soundOn);
  assert.deepEqual(
    (await admin.listPending()).map((row) => row.revision),
    [1, 2, 3],
  );
});
