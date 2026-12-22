import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { gameRef, quickRef, scopeRef, timerRef } from "../../../src/classroom/records.ts";
import {
  TOOL_OWNERS,
  ValidationError,
  initialQuickValue,
  initialTimerValue,
} from "../../../src/storage/index.ts";
import {
  acknowledgeReplicaPending,
  applyReplicaPull,
  hasDirtyReplicaScopes,
  quarantineReplicaPending,
  readDeliveryHead,
  readReplicaState,
} from "../../../src/storage/replica.ts";
import { StorageDatabase } from "../../../src/storage/schema.ts";
import { getStoreBackend } from "../../../src/storage/store.ts";
import type {
  GameRecord,
  RecordChange,
  RecordGuard,
  StoredRecord,
} from "../../../src/storage/types.ts";
import {
  checkSubmission,
  installSnapshot,
  DeliveryError,
  openReplica,
  startDelivery,
  hasPending,
  type DeliveryState,
  type DeliveryTransport,
  type ReplicaSnapshot,
} from "../../../src/sync/delivery.ts";
import { groupInitChanges, scopeValue, uuid } from "../../support/records.ts";
import { commitToken, createTestContext, rejectionOf } from "../../support/storage/store.ts";

function gameValue(id: string, name = "Lekcja"): GameRecord {
  return {
    header: { id, name },
    data: {
      teams: [],
      matches: [],
      courts: 1,
      duration: 30,
      minutes: 4,
      change: 1,
      score: true,
      stage: "setup",
    },
  };
}

function gameRecord(id: string, value: GameRecord, version: string): StoredRecord {
  return { kind: "game", target: gameRef(id), value, version };
}

function quickGroupRecords(
  groupId: string,
  participantId: string,
  displayName: string,
  version: string,
): StoredRecord[] {
  return groupInitChanges(
    groupId,
    participantId,
    displayName,
    scopeValue("quick", "losik"),
    null,
  ).map((change) => {
    if (change.op !== "put") throw new Error("Quick group initialization only puts.");
    return {
      kind: change.target.kind,
      target: change.target,
      value: change.value,
      version,
    } as unknown as StoredRecord;
  });
}

function baselineSnapshot(
  generation: string,
  cursor = 0,
  records: readonly StoredRecord[] = [],
  deleted: readonly RecordGuard[] = [],
): ReplicaSnapshot {
  return {
    generation,
    cursor,
    records: [
      {
        kind: "timer",
        target: timerRef(),
        value: initialTimerValue(),
        version: uuid(890),
      },
      ...TOOL_OWNERS.map((tool, index): StoredRecord => ({
        kind: "quick",
        target: quickRef(tool),
        value: initialQuickValue(),
        version: uuid(891 + index),
      })),
      ...records,
    ],
    deleted: [...deleted],
  };
}

function decodeBatch(bytes: Uint8Array): { batchId: string } {
  return JSON.parse(new TextDecoder().decode(bytes)) as { batchId: string };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

async function waitFor<T>(
  probe: () => T | undefined | false | Promise<T | undefined | false>,
  label: string,
  timeoutMs = 5_000,
): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function recordStates() {
  const states: DeliveryState[] = [];
  return {
    states,
    notify(state: DeliveryState) {
      states.push(state);
    },
    waitFor(state: DeliveryState, timeoutMs?: number) {
      return waitFor(() => states.includes(state), state, timeoutMs);
    },
  };
}

async function editGame(
  admin: Awaited<ReturnType<typeof openReplica>>,
  gameId: string,
  expected: string,
  name: string,
) {
  const result = await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef(gameId),
        expected,
        value: gameValue(gameId, name),
      },
    ],
  });
  return commitToken(result);
}

test("delivery sends pending bytes, pulls from the durable cursor and stays active", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 3));
  const pendingVersion = await editGame(admin, "lekcja/gra:1", "absent", "Lokalna");
  const storedBytes = (await admin.getPending(pendingVersion))!.bytes;

  const writeCalls: Uint8Array[] = [];
  const pullCalls: Array<{ generation: string; cursor: number }> = [];
  const remote = gameRecord("lekcja/gra:2", gameValue("lekcja/gra:2", "Zdalna"), uuid(901));
  const transport: DeliveryTransport = {
    async write(bytes) {
      writeCalls.push(new Uint8Array(bytes));
    },
    async pull(requestedGeneration, cursor) {
      pullCalls.push({ generation: requestedGeneration, cursor });
      if (cursor === 3) {
        return { generation, cursor: 4, records: [remote], deleted: [] };
      }
      return { generation, cursor: 5, records: [], deleted: [] };
    },
  };
  const states = recordStates();
  const stop = startDelivery(admin, transport, states.notify);
  t.after(stop);
  await states.waitFor("confirmed");
  assert.deepEqual(writeCalls[0], storedBytes);
  assert.deepEqual(pullCalls[0], { generation, cursor: 3 });
  assert.equal(await hasPending(admin), false);
  assert.deepEqual(await admin.store.read(gameRef("lekcja/gra:2")), remote);
  assert.equal((await readReplicaState(admin)).cursor, 4);
  assert.deepEqual(states.states.slice(0, 2), ["pending", "confirmed"]);

  await editGame(admin, "lekcja/gra:3", "absent", "Druga");
  await waitFor(() => writeCalls.length === 2, "second local write");
  await waitFor(() => pullCalls.length === 2, "second pull");
  await waitFor(
    () => states.states.filter((state) => state === "confirmed").length >= 2,
    "reconfirmation",
  );
  assert.equal((await readReplicaState(admin)).cursor, 5);
  stop();
});

test("delivery retries immutable bytes after backoff and preserves them across reopen", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  let admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const version = await editGame(admin, "lekcja/gra:1", "absent", "Lokalna");
  const storedBytes = (await admin.getPending(version))!.bytes;

  const times: number[] = [];
  const sent: Uint8Array[] = [];
  let attempts = 0;
  const transport: DeliveryTransport = {
    async write(bytes) {
      attempts += 1;
      times.push(Date.now());
      sent.push(new Uint8Array(bytes));
      // Only a typed rejection permits quarantine, even if a network error has the same message.
      if (attempts === 1) throw new Error("conflict");
    },
    async pull() {
      return { generation, cursor: 1, records: [], deleted: [] };
    },
  };
  const states = recordStates();
  const stop = startDelivery(admin, transport, states.notify);
  t.after(stop);
  await states.waitFor("offline");
  assert.equal(sent.length, 1);
  assert.equal(await hasPending(admin), true);
  assert.deepEqual((await admin.getPending(version))!.bytes, storedBytes);
  await states.waitFor("confirmed", 5_000);
  assert.ok(times.length >= 2);
  assert.ok(times[1]! - times[0]! >= 200, "retry should wait for jittered backoff");
  for (const bytes of sent) assert.deepEqual(bytes, storedBytes);
  stop();

  const reopenWorkspace = crypto.randomUUID();
  let durable = await openReplica(reopenWorkspace, generation);
  t.after(() => durable.close());
  await installSnapshot(durable, baselineSnapshot(generation, 0));
  const durableVersion = await editGame(durable, "lekcja/gra:9", "absent", "Durable");
  const durableBytes = (await durable.getPending(durableVersion))!.bytes;
  durable.close();
  durable = await openReplica(reopenWorkspace, generation);
  const reopenedSent: Uint8Array[] = [];
  const statesAgain = recordStates();
  const stopAgain = startDelivery(
    durable,
    {
      async write(bytes) {
        reopenedSent.push(new Uint8Array(bytes));
      },
      async pull() {
        return { generation, cursor: 1, records: [], deleted: [] };
      },
    },
    statesAgain.notify,
  );
  t.after(stopAgain);
  await statesAgain.waitFor("confirmed");
  assert.deepEqual(reopenedSent[0], durableBytes);
  assert.equal(await hasPending(durable), false);
});

test("stopping delivery aborts unfinished write preparation without dropping pending work", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const version = await editGame(admin, "lekcja/gra:1", "absent", "Lokalna");
  const storedBytes = (await admin.getPending(version))!.bytes;
  const started = deferred<AbortSignal>();
  const reply = deferred<void>();
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      write(_bytes, _batch, signal) {
        assert.ok(signal);
        started.resolve(signal);
        return reply.promise;
      },
      async pull() {
        throw new Error("unexpected pull");
      },
    },
    states.notify,
  );
  t.after(stop);
  const signal = await started.promise;
  assert.equal(signal.aborted, false);
  stop();
  assert.equal(signal.aborted, true);
  reply.resolve();
  assert.equal(states.states.includes("offline"), false);
  assert.equal(await hasPending(admin), true);
  assert.deepEqual((await admin.getPending(version))!.bytes, storedBytes);
});

test("a missing pending revision cannot hide unsent work from sign-out or delivery", async (t) => {
  const context = createTestContext(t);
  const profile = { kind: "enrolled", workspaceId: crypto.randomUUID() } as const;
  const generation = uuid(902);
  const admin = await context.open(profile, { generation });
  await installSnapshot(admin, baselineSnapshot(generation, 1));
  const target = timerRef();
  for (const workMs of [70000, 80000]) {
    const timer = await admin.store.read(target);
    assert.ok(timer);
    const value = { status: "stopped", settings: { ...timer.value.settings, workMs } } as const;
    await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: [{ op: "put", target, expected: timer.version, value }],
    });
    if (workMs === 70000) {
      const { head } = await readDeliveryHead(admin);
      assert.ok(head);
      await getStoreBackend(admin).db.pending.put(Object.assign({}, head, { revision: null }));
      assert.equal(await hasPending(admin), true);
    }
  }
  admin.close();
  const reopened = await context.open(profile);
  await assert.rejects(readDeliveryHead(reopened), ValidationError);
  await assert.rejects(installSnapshot(reopened, baselineSnapshot(generation, 2)), ValidationError);
  assert.match(await reopened.exportBackup(), /"workMs":80000/);
});

test("unreadable pending bytes block pulls through reopen until a reviewed replacement", async (t) => {
  const context = createTestContext(t);
  const profile = { kind: "enrolled", workspaceId: crypto.randomUUID() } as const;
  const generation = uuid(901);
  const admin = await context.open(profile, {
    generation,
    encodePending: () => new Uint8Array([0xff]),
  });
  const snapshot = baselineSnapshot(generation, 1);
  await installSnapshot(admin, snapshot, 0);
  const target = timerRef();
  const timer = await admin.store.read(target);
  assert.ok(timer);
  const local = {
    status: "stopped",
    settings: { ...timer.value.settings, workMs: 70000 },
  } as const;
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [{ op: "put", target, expected: timer.version, value: local }],
  });
  const revision = await admin.store.getRevision();
  const remote = baselineSnapshot(generation, 2);
  const calls: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const handle = attempt === 0 ? admin : await context.open(profile);
    const states = recordStates();
    const stop = startDelivery(
      handle,
      {
        async write() {
          calls.push("write");
        },
        async pull() {
          calls.push("pull");
          return remote;
        },
      },
      states.notify,
    );
    t.after(stop);
    await states.waitFor("attention");
    stop();
    assert.deepEqual(calls, []);
    assert.equal(await applyReplicaPull(handle, generation, 1, remote), "pending");
    assert.equal((await readReplicaState(handle)).cursor, 1);
    assert.deepEqual((await handle.store.read(target))?.value, local);
    assert.match(await handle.exportBackup(), /"workMs":70000/);
    handle.close();
  }
  const reopened = await context.open(profile);
  await assert.rejects(installSnapshot(reopened, remote, revision - 1), ValidationError);
  await installSnapshot(reopened, remote, revision);
  assert.equal(await hasPending(reopened), false);
  assert.deepEqual((await reopened.store.read(target))?.value, initialTimerValue());
});

test("a malformed game base keeps the pending edit available for recovery", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = uuid(902);
  const gameId = "game";
  const before = gameRecord(gameId, gameValue(gameId), uuid(903));
  const admin = await createTestContext(t).open(
    { kind: "enrolled", workspaceId },
    {
      generation,
      encodePending: ({ batchId, plan }) =>
        new TextEncoder().encode(
          JSON.stringify({
            workspaceId,
            generation,
            batchId,
            ...plan,
            gameBases: [{ gameId, value: gameValue("different") }],
          }),
        ),
    },
  );
  await installSnapshot(admin, baselineSnapshot(generation, 1, [before]), 0);
  const batch = await editGame(admin, gameId, before.version, "Lokalna");
  await assert.rejects(quarantineReplicaPending(admin, batch, "invalid"), ValidationError);
  const states = recordStates();
  const calls: string[] = [];
  t.after(
    startDelivery(
      admin,
      {
        async write() {
          calls.push("write");
          throw new DeliveryError("invalid");
        },
        async pull() {
          calls.push("pull");
          return baselineSnapshot(generation, 2, [before]);
        },
      },
      states.notify,
    ),
  );
  await states.waitFor("attention");
  assert.deepEqual(calls, []);
  assert.equal((await readDeliveryHead(admin)).head?.batchId, batch);
  assert.match(await admin.exportBackup(), /Lokalna/);
});

test("delivery quarantines rejected descendants and lets unrelated batches continue", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const first = await editGame(admin, "lekcja/gra:1", "absent", "Pierwsza");
  const second = await editGame(admin, "lekcja/gra:2", "absent", "Druga");
  const third = await editGame(admin, "lekcja/gra:1", first, "Trzecia");
  assert.deepEqual(
    (await admin.listPending()).map((row) => row.batchId),
    [first, second, third],
  );

  const writes: string[] = [];
  const pulls: Array<{ generation: string; cursor: number }> = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write(bytes) {
        const body = decodeBatch(bytes);
        writes.push(body.batchId);
        if (body.batchId === first) throw new DeliveryError("conflict");
      },
      async pull(requestedGeneration, cursor) {
        pulls.push({ generation: requestedGeneration, cursor });
        return { generation, cursor: 1, records: [], deleted: [] };
      },
    },
    states.notify,
  );
  t.after(stop);
  await states.waitFor("attention");
  // The rejection is reported before delivery continues with unrelated work.
  await waitFor(async () => (await readReplicaState(admin)).cursor === 1, "post-conflict pull");
  assert.deepEqual(writes, [first, second]);
  assert.deepEqual(pulls[0], { generation, cursor: 0 });
  assert.equal(await hasPending(admin), false);
  assert.equal(await hasDirtyReplicaScopes(admin), true);
  assert.equal((await admin.store.read(gameRef("lekcja/gra:1")))?.version, third);
  assert.equal((await readReplicaState(admin)).cursor, 1);
});

test("delivery preserves conflicting local records for export until a reviewed replacement", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const gameA = "lekcja/gra:a";
  const gameB = "lekcja/gra:b";
  const gameC = "lekcja/gra:c";
  const baselineVersion = uuid(940);
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(
    admin,
    baselineSnapshot(generation, 1, [
      gameRecord(gameA, gameValue(gameA, "Bazowa"), baselineVersion),
    ]),
  );
  const batchA = await editGame(admin, gameA, baselineVersion, "Lokalna A");
  const batchB = await editGame(admin, gameB, "absent", "Lokalna B");

  const writes: string[] = [];
  const pulls: Array<{ generation: string; cursor: number }> = [];
  const serverGameA = gameRecord(gameA, gameValue(gameA, "Scalona"), uuid(941));
  const serverGameB = gameRecord(gameB, gameValue(gameB, "Lokalna B"), batchB);
  const serverGameC = gameRecord(gameC, gameValue(gameC, "Zdalna"), uuid(942));
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write(bytes) {
        const body = decodeBatch(bytes);
        writes.push(body.batchId);
        if (body.batchId === batchA) throw new DeliveryError("conflict");
      },
      async pull(requestedGeneration, cursor) {
        pulls.push({ generation: requestedGeneration, cursor });
        return {
          generation,
          cursor: 2,
          records: [serverGameA, serverGameB, serverGameC],
          deleted: [],
        };
      },
    },
    states.notify,
  );
  t.after(stop);
  await states.waitFor("attention");
  await waitFor(async () => (await readReplicaState(admin)).cursor === 2, "post-conflict pull");
  assert.deepEqual(writes, [batchA, batchB]);
  assert.deepEqual(pulls, [{ generation, cursor: 1 }]);
  assert.equal(await hasPending(admin), false);
  assert.equal(await hasDirtyReplicaScopes(admin), true);
  assert.equal((await admin.store.read(gameRef(gameA)))?.value.header.name, "Lokalna A");
  assert.equal((await admin.store.read(gameRef(gameB)))?.value.header.name, "Lokalna B");
  assert.equal((await admin.store.read(gameRef(gameC)))?.value.header.name, "Zdalna");
  const exported = await admin.exportBackup();
  const exportedGameA = JSON.parse(exported).records.find(
    (row: { target: { kind: string; gameId?: string } }) =>
      row.target.kind === "game" && row.target.gameId === gameA,
  );
  assert.equal(exportedGameA.value.header.name, "Lokalna A");
  assert.equal(exported.includes("Scalona"), false);

  stop();

  const restarted = await openReplica(workspaceId, generation);
  t.after(() => restarted.close());
  const restartStates = recordStates();
  const stopRestart = startDelivery(
    restarted,
    {
      async write() {
        throw new Error("unexpected write");
      },
      async pull(requestedGeneration, cursor) {
        return { generation: requestedGeneration, cursor, records: [], deleted: [] };
      },
    },
    restartStates.notify,
  );
  t.after(stopRestart);
  await restartStates.waitFor("attention");
  assert.equal(await hasDirtyReplicaScopes(restarted), true);
  assert.equal((await restarted.store.read(gameRef(gameA)))?.value.header.name, "Lokalna A");
  stopRestart();
  assert.equal(restartStates.states.includes("confirmed"), false);

  await installSnapshot(
    restarted,
    baselineSnapshot(generation, 3, [serverGameA, serverGameC]),
    await restarted.store.getRevision(),
  );
  assert.equal(await hasDirtyReplicaScopes(restarted), false);
  assert.equal((await restarted.store.read(gameRef(gameA)))?.value.header.name, "Scalona");
  const resolvedExport = await restarted.exportBackup();
  assert.equal(resolvedExport.includes("Scalona"), true);
  assert.equal(resolvedExport.includes("Lokalna A"), false);
  const resolvedStates = recordStates();
  const stopResolved = startDelivery(
    restarted,
    {
      async write() {
        throw new Error("unexpected write");
      },
      async pull(requestedGeneration, cursor) {
        return { generation: requestedGeneration, cursor, records: [], deleted: [] };
      },
    },
    resolvedStates.notify,
  );
  t.after(stopResolved);
  await resolvedStates.waitFor("confirmed");
  assert.equal(resolvedStates.states.includes("attention"), false);
  stopResolved();
});

test("notifications during a pull cause one trailing pull and stop with delivery", async (t) => {
  const generation = crypto.randomUUID();
  const admin = await openReplica(crypto.randomUUID(), generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const first = deferred<ReplicaSnapshot>();
  const cursors: number[] = [];
  let hint!: (event: "ready" | "changed") => void;
  let closed = false;
  const stop = startDelivery(
    admin,
    {
      async write() {
        throw new Error("unexpected write");
      },
      async pull(_, cursor) {
        cursors.push(cursor);
        if (cursors.length === 1) return first.promise;
        return { generation, cursor: 2, records: [], deleted: [] };
      },
      listen(notify) {
        hint = notify;
        return () => {
          closed = true;
        };
      },
    },
    recordStates().notify,
  );
  t.after(stop);
  await waitFor(() => cursors.length === 1, "initial pull");
  hint("ready");
  hint("changed");
  hint("changed");
  first.resolve({ generation, cursor: 1, records: [], deleted: [] });
  await waitFor(() => cursors.length === 2, "trailing pull", 1500);
  stop();
  hint("changed");
  assert.equal(closed, true);
  assert.deepEqual(cursors, [0, 1]);
});

test("delivery pulls periodically while visible without local edits", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const pullCalls: Array<{ generation: string; cursor: number }> = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write() {
        throw new Error("unexpected write");
      },
      async pull(requestedGeneration, cursor) {
        pullCalls.push({ generation: requestedGeneration, cursor });
        return { generation, cursor: cursor + 1, records: [], deleted: [] };
      },
    },
    states.notify,
  );
  t.after(stop);
  await states.waitFor("confirmed");
  await waitFor(() => pullCalls.length >= 2, "periodic pull", 5_000);
  assert.deepEqual(pullCalls.slice(0, 2), [
    { generation, cursor: 0 },
    { generation, cursor: 1 },
  ]);
  stop();
});

test("delivery pulls completely after a pending edit appears mid-pull", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const remote = gameRecord("lekcja/gra:2", gameValue("lekcja/gra:2", "Zdalna"), uuid(920));
  const firstPull = deferred<ReplicaSnapshot>();
  let pullCount = 0;
  const pullCalls: Array<{ generation: string; cursor: number }> = [];
  const writeCalls: Uint8Array[] = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write(bytes) {
        writeCalls.push(new Uint8Array(bytes));
      },
      pull(requestedGeneration, cursor) {
        pullCount += 1;
        pullCalls.push({ generation: requestedGeneration, cursor });
        if (pullCount === 1) return firstPull.promise;
        return Promise.resolve({ generation, cursor: 1, records: [remote], deleted: [] });
      },
    },
    states.notify,
  );
  t.after(stop);
  await waitFor(() => pullCalls.length === 1, "first pull");
  await editGame(admin, "lekcja/gra:1", "absent", "Lokalna");
  firstPull.resolve({ generation, cursor: 1, records: [remote], deleted: [] });
  await states.waitFor("confirmed");
  assert.equal(writeCalls.length, 1);
  assert.equal(pullCalls.length, 2);
  assert.deepEqual(pullCalls, [
    { generation, cursor: 0 },
    { generation, cursor: 0 },
  ]);
  assert.equal((await readReplicaState(admin)).cursor, 1);
  assert.deepEqual(await admin.store.read(gameRef("lekcja/gra:2")), remote);
  assert.equal((await admin.store.read(gameRef("lekcja/gra:1")))?.value.header.name, "Lokalna");
});

test("delivery discards a stale pull when another handle advances the cursor", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  const peer = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  t.after(() => peer.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const staleRecord = gameRecord("lekcja/gra:1", gameValue("lekcja/gra:1", "Stara"), uuid(930));
  const currentRecord = gameRecord("lekcja/gra:2", gameValue("lekcja/gra:2", "Nowa"), uuid(931));
  const firstPull = deferred<ReplicaSnapshot>();
  let pullCount = 0;
  const pullCalls: Array<{ generation: string; cursor: number }> = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write() {},
      pull(requestedGeneration, cursor) {
        pullCount += 1;
        pullCalls.push({ generation: requestedGeneration, cursor });
        if (pullCount === 1) return firstPull.promise;
        return Promise.resolve({ generation, cursor, records: [], deleted: [] });
      },
    },
    states.notify,
  );
  t.after(stop);
  await waitFor(() => pullCalls.length === 1, "first pull");
  assert.equal(
    await applyReplicaPull(peer, generation, 0, {
      generation,
      cursor: 2,
      records: [currentRecord],
      deleted: [],
    }),
    "applied",
  );
  firstPull.resolve({
    generation,
    cursor: 1,
    records: [staleRecord],
    deleted: [],
  });
  await states.waitFor("confirmed");
  assert.deepEqual(pullCalls, [
    { generation, cursor: 0 },
    { generation, cursor: 2 },
  ]);
  assert.equal((await readReplicaState(admin)).cursor, 2);
  assert.deepEqual(await admin.store.read(gameRef("lekcja/gra:2")), currentRecord);
  assert.equal(await admin.store.read(gameRef("lekcja/gra:1")), undefined);
});

test("delivery reports generation fences, revoked devices and validation failures", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  await editGame(admin, "lekcja/gra:1", "absent", "Lokalna");

  const generationStates = recordStates();
  const stopGeneration = startDelivery(
    admin,
    {
      async write() {
        throw new DeliveryError("generation");
      },
      async pull() {
        throw new Error("unexpected pull");
      },
    },
    generationStates.notify,
  );
  t.after(stopGeneration);
  await generationStates.waitFor("generation");
  assert.equal(await hasPending(admin), true);
  stopGeneration();

  const revokedStates = recordStates();
  const stopRevoked = startDelivery(
    admin,
    {
      async write() {
        throw new DeliveryError("revoked");
      },
      async pull() {
        throw new Error("unexpected pull");
      },
    },
    revokedStates.notify,
  );
  t.after(stopRevoked);
  await revokedStates.waitFor("revoked");
  assert.equal(await hasPending(admin), true);
  stopRevoked();

  const fencedWorkspace = crypto.randomUUID();
  const fencedGeneration = crypto.randomUUID();
  const oldAdmin = await openReplica(fencedWorkspace, fencedGeneration);
  t.after(() => oldAdmin.close());
  await installSnapshot(oldAdmin, baselineSnapshot(fencedGeneration, 0));
  const replacingAdmin = await openReplica(fencedWorkspace);
  t.after(() => replacingAdmin.close());
  const nextGeneration = crypto.randomUUID();
  await installSnapshot(replacingAdmin, baselineSnapshot(nextGeneration, 0));
  const fencedStates = recordStates();
  const stopFenced = startDelivery(
    oldAdmin,
    {
      async write() {},
      async pull() {
        throw new Error("unexpected pull");
      },
    },
    fencedStates.notify,
  );
  t.after(stopFenced);
  await fencedStates.waitFor("generation");
  stopFenced();

  const invalidWorkspace = crypto.randomUUID();
  const invalidAdmin = await openReplica(invalidWorkspace, generation);
  t.after(() => invalidAdmin.close());
  await installSnapshot(invalidAdmin, baselineSnapshot(generation, 0));
  const invalidStates = recordStates();
  const stopInvalid = startDelivery(
    invalidAdmin,
    {
      async write() {},
      async pull() {
        return {
          generation,
          cursor: 1,
          records: [],
          deleted: [{ target: gameRef("lekcja/gra:1"), expected: "absent" as never }],
        };
      },
    },
    invalidStates.notify,
  );
  t.after(stopInvalid);
  await invalidStates.waitFor("attention");
  assert.equal((await readReplicaState(invalidAdmin)).cursor, 0);
});

test("Web Locks let a waiting delivery take over after the holder stops", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const firstAdmin = await openReplica(workspaceId, generation);
  const secondAdmin = await openReplica(workspaceId);
  t.after(() => firstAdmin.close());
  t.after(() => secondAdmin.close());
  await installSnapshot(firstAdmin, baselineSnapshot(generation, 0));
  const version = await editGame(firstAdmin, "lekcja/gra:1", "absent", "Lokalna");
  const storedBytes = (await firstAdmin.getPending(version))!.bytes;

  const firstWrite = deferred<void>();
  const firstCalls: Uint8Array[] = [];
  const secondCalls: Uint8Array[] = [];
  const firstStates = recordStates();
  const secondStates = recordStates();
  const stopFirst = startDelivery(
    firstAdmin,
    {
      write(bytes) {
        firstCalls.push(new Uint8Array(bytes));
        return firstWrite.promise;
      },
      async pull() {
        return { generation, cursor: 1, records: [], deleted: [] };
      },
    },
    firstStates.notify,
  );
  t.after(stopFirst);
  await waitFor(() => firstCalls.length === 1, "first write");
  const stopSecond = startDelivery(
    secondAdmin,
    {
      async write(bytes) {
        secondCalls.push(new Uint8Array(bytes));
      },
      async pull() {
        return { generation, cursor: 1, records: [], deleted: [] };
      },
    },
    secondStates.notify,
  );
  t.after(stopSecond);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(secondCalls.length, 0);
  stopFirst();
  await secondStates.waitFor("confirmed");
  assert.deepEqual(secondCalls[0], storedBytes);
  assert.equal(await hasPending(secondAdmin), false);
  stopSecond();
  firstWrite.resolve();
});

test("pulling a winning quick list expands dirty scopes and still installs unrelated changes", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 1));
  const localGroupId = uuid(950);
  const localParticipantId = uuid(951);
  const quickBaselineVersion = uuid(891 + TOOL_OWNERS.indexOf("losik"));
  const localQuickBatch = commitToken(
    await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: [
        ...groupInitChanges(
          localGroupId,
          localParticipantId,
          "Lokalna",
          scopeValue("quick", "losik"),
          null,
        ),
        {
          op: "put",
          target: quickRef("losik"),
          expected: quickBaselineVersion,
          value: { groupId: localGroupId },
        },
      ] as RecordChange[],
    }),
  );
  const localGameId = "lekcja/gra:lokalna";
  const localGameBatch = await editGame(admin, localGameId, "absent", "Lokalna gra");

  const remoteGroupId = uuid(960);
  const remoteParticipantId = uuid(961);
  const remoteVersion = uuid(962);
  const remoteQuickVersion = uuid(963);
  const remoteGame = gameRecord(
    "lekcja/gra:zdalna",
    gameValue("lekcja/gra:zdalna", "Zdalna gra"),
    uuid(964),
  );
  const remoteRecords = [
    ...quickGroupRecords(remoteGroupId, remoteParticipantId, "Zdalna", remoteVersion),
    {
      kind: "quick",
      target: quickRef("losik"),
      value: { groupId: remoteGroupId },
      version: remoteQuickVersion,
    } satisfies StoredRecord,
  ];
  const writes: string[] = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write(bytes) {
        const body = decodeBatch(bytes);
        writes.push(body.batchId);
        if (body.batchId === localQuickBatch) throw new DeliveryError("conflict");
      },
      async pull(requestedGeneration, cursor) {
        return {
          generation: requestedGeneration,
          cursor: 2,
          records: cursor === 1 ? [...remoteRecords, remoteGame] : [],
          deleted: [],
        };
      },
    },
    states.notify,
  );
  t.after(stop);
  await states.waitFor("attention");
  await waitFor(async () => (await readReplicaState(admin)).cursor === 2, "quick list pull");
  assert.deepEqual(writes, [localQuickBatch, localGameBatch]);
  assert.equal(await hasDirtyReplicaScopes(admin), true);
  assert.equal((await readReplicaState(admin)).cursor, 2);
  const quick = await admin.store.read(quickRef("losik"));
  assert.deepEqual(quick?.value, { groupId: localGroupId });
  assert.equal((await admin.store.read(scopeRef(localGroupId)))?.value.scope, "quick");
  assert.equal(await admin.store.read(scopeRef(remoteGroupId)), undefined);
  assert.equal((await admin.store.read(gameRef(localGameId)))?.value.header.name, "Lokalna gra");
  assert.deepEqual(await admin.store.read(gameRef("lekcja/gra:zdalna")), remoteGame);
  const exported = await admin.exportBackup();
  const parsedExport = JSON.parse(exported) as {
    records: Array<{ target: { kind: string; groupId?: string; gameId?: string } }>;
  };
  assert.equal(
    parsedExport.records.some(
      (row) => row.target.kind === "scope" && row.target.groupId === remoteGroupId,
    ),
    false,
  );
  const inspect = new StorageDatabase(
    `klasownia-classroom-enrolled-${encodeURIComponent(workspaceId)}`,
    {},
  );
  await inspect.open();
  try {
    assert.deepEqual(
      (await inspect.dirtyScopes.toArray()).map((row) => row.scope).sort(),
      [`group:${localGroupId}`, `group:${remoteGroupId}`, "quick:losik"].sort(),
    );
  } finally {
    inspect.close();
  }
  stop();
});

test("delivery yields and resumes beyond 1000 queued writes without unsubscribing", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 0));
  const batchIds: string[] = [];
  for (let index = 0; index < 1001; index += 1) {
    const result = await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(`lekcja/gra:${index}`),
          expected: "absent",
          value: gameValue(`lekcja/gra:${index}`, "Gra"),
        },
      ],
    });
    batchIds.push(commitToken(result));
  }
  let writes = 0;
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write() {
        writes += 1;
      },
      async pull(requestedGeneration, cursor) {
        return { generation: requestedGeneration, cursor: cursor + 1, records: [], deleted: [] };
      },
    },
    states.notify,
  );
  t.after(stop);
  await states.waitFor("confirmed", 20_000);
  assert.equal(writes, 1001);
  assert.equal(await hasPending(admin), false);
  assert.equal((await readReplicaState(admin)).cursor, 1);
  assert.equal(states.states.includes("attention"), false);
  await admin.store.transact({
    fence: admin.store.fence,
    guards: [],
    changes: [
      {
        op: "put",
        target: gameRef("lekcja/gra:0"),
        expected: batchIds[0]!,
        value: gameValue("lekcja/gra:0", "Po"),
      },
    ],
  });
  await waitFor(() => writes === 1002, "post-yield delivery", 5_000);
  await waitFor(
    () => states.states.filter((state) => state === "confirmed").length >= 2,
    "reconfirm",
  );
  assert.equal((await readReplicaState(admin)).cursor, 2);
  stop();
});

test("a concurrent commit cannot pair an empty outbox with the new revision", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const reader = await openReplica(workspaceId, generation);
  const writer = await openReplica(workspaceId, generation);
  t.after(() => reader.close());
  t.after(() => writer.close());
  await installSnapshot(reader, baselineSnapshot(generation, 0));
  const revision = await reader.store.getRevision();
  const id = "cup";
  const [observed, saved] = await Promise.all([
    readDeliveryHead(reader),
    writer.store.transact({
      fence: writer.store.fence,
      guards: [],
      changes: [{ op: "put", target: gameRef(id), expected: "absent", value: gameValue(id) }],
    }),
  ]);
  if (observed.head) {
    assert.equal(observed.head.batchId, commitToken(saved));
    assert.equal(observed.revision, revision + 1);
  } else {
    assert.equal(observed.revision, revision);
  }
  await acknowledgeReplicaPending(writer, commitToken(saved));
  assert.equal((await readDeliveryHead(reader)).revision, revision + 1);
});

test("stale pulls are fenced by the workspace revision before the request", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const gameId = "lekcja/gra:1";
  const baselineVersion = uuid(970);
  const admin = await openReplica(workspaceId, generation);
  const other = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  t.after(() => other.close());
  await installSnapshot(
    admin,
    baselineSnapshot(generation, 0, [
      gameRecord(gameId, gameValue(gameId, "Bazowa"), baselineVersion),
    ]),
  );
  const stalePull = deferred<ReplicaSnapshot>();
  const freshPull = deferred<ReplicaSnapshot>();
  let pullCount = 0;
  const pullCalls: Array<{ generation: string; cursor: number }> = [];
  const states = recordStates();
  const stop = startDelivery(
    admin,
    {
      async write() {
        throw new Error("unexpected write");
      },
      pull(requestedGeneration, cursor) {
        pullCount += 1;
        pullCalls.push({ generation: requestedGeneration, cursor });
        if (pullCount === 1) return stalePull.promise;
        if (pullCount === 2) return freshPull.promise;
        return Promise.resolve({
          generation: requestedGeneration,
          cursor,
          records: [],
          deleted: [],
        });
      },
    },
    states.notify,
  );
  t.after(stop);
  await waitFor(() => pullCalls.length === 1, "first pull");
  const acknowledgedBatch = commitToken(
    await other.store.transact({
      fence: other.store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: gameRef(gameId),
          expected: baselineVersion,
          value: gameValue(gameId, "Nowa"),
        },
      ],
    }),
  );
  await acknowledgeReplicaPending(other, acknowledgedBatch);
  stalePull.resolve({
    generation,
    cursor: 1,
    records: [gameRecord(gameId, gameValue(gameId, "Bazowa"), baselineVersion)],
    deleted: [],
  });
  await waitFor(() => pullCalls.length === 2, "fenced retry");
  assert.deepEqual(pullCalls, [
    { generation, cursor: 0 },
    { generation, cursor: 0 },
  ]);
  assert.equal((await admin.store.read(gameRef(gameId)))?.value.header.name, "Nowa");
  freshPull.resolve({
    generation,
    cursor: 1,
    records: [gameRecord(gameId, gameValue(gameId, "Nowa"), acknowledgedBatch)],
    deleted: [],
  });
  await states.waitFor("confirmed");
  assert.equal((await admin.store.read(gameRef(gameId)))?.value.header.name, "Nowa");
  assert.equal((await readReplicaState(admin)).cursor, 1);
  stop();
});

test("installSnapshot rejects a stale expected local revision without replacing data", async (t) => {
  const workspaceId = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const gameId = "lekcja/gra:1";
  const admin = await openReplica(workspaceId, generation);
  t.after(() => admin.close());
  await installSnapshot(admin, baselineSnapshot(generation, 1));
  const revision = await admin.store.getRevision();
  const localBatch = await editGame(admin, gameId, "absent", "Lokalna");
  const pendingBefore = await admin.listPending();
  const serverGame = gameRecord(gameId, gameValue(gameId, "Zdalna"), uuid(980));
  const replacement = baselineSnapshot(generation, 2, [serverGame]);
  const stale = await rejectionOf(() => installSnapshot(admin, replacement, revision));
  assert.ok(stale instanceof ValidationError);
  assert.deepEqual(await admin.listPending(), pendingBefore);
  assert.equal((await admin.store.read(gameRef(gameId)))?.value.header.name, "Lokalna");
  assert.equal(await admin.store.getRevision(), revision + 1);
  assert.equal((await readReplicaState(admin)).cursor, 1);
  const reviewed = { revision: await admin.store.getRevision() };
  const pending = { batchId: localBatch };
  await checkSubmission(admin, pending);
  await checkSubmission(admin, reviewed);
  await installSnapshot(admin, replacement, reviewed.revision);
  await assert.rejects(checkSubmission(admin, pending), /Classroom changed/);
  await assert.rejects(checkSubmission(admin, reviewed), /Classroom changed/);
  assert.deepEqual(await admin.listPending(), []);
  assert.deepEqual(await admin.store.read(gameRef(gameId)), serverGame);
  assert.equal((await readReplicaState(admin)).cursor, 2);
  assert.equal(await admin.store.getRevision(), revision + 2);
});
