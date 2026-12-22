import test from "node:test";
import assert from "node:assert/strict";
import { createTestContext } from "../../support/storage/store.ts";
import { seedGroup } from "../../support/storage/participants.ts";
import { uuid } from "../../support/records.ts";
import { quickRef, timerRef } from "../../../src/classroom/records.ts";
import { TOOL_OWNERS, initialQuickValue, initialTimerValue } from "../../../src/storage/index.ts";
import { applyReplicaPull, readDeliveryHead } from "../../../src/storage/replica.ts";
import { eraseReplica } from "../../../src/storage/sign-out.ts";
import { GenerationMismatchError } from "../../../src/storage/errors.ts";
import { installSnapshot, type ReplicaSnapshot } from "../../../src/sync/delivery.ts";

test("sign-out clears only the reviewed replica and fences handles left in other tabs", async (t) => {
  const ctx = createTestContext(t);
  const profile = { kind: "enrolled", workspaceId: uuid(51) } as const;
  const local = await ctx.open();
  const shared = await ctx.open(profile);
  const other = await ctx.open(profile);
  const group = {
    groupId: uuid(52),
    members: [{ id: uuid(53), displayName: "Ala", label: 1 }],
  };
  await seedGroup(local.store, group);
  const revision = await shared.store.getRevision();
  await seedGroup(other.store, group);
  await assert.rejects(eraseReplica(shared, revision), GenerationMismatchError);
  assert.match(await shared.exportBackup(), /Ala/);
  assert.ok((await shared.listPending()).length);
  await eraseReplica(shared, await shared.store.getRevision());
  await assert.rejects(other.exportBackup(), GenerationMismatchError);
  const reopened = await ctx.open(profile);
  assert.deepEqual(await reopened.listPending(), []);
  assert.doesNotMatch(await reopened.exportBackup(), /Ala/);
  await assert.rejects(
    eraseReplica(local, await local.store.getRevision()),
    GenerationMismatchError,
  );
  assert.match(await local.exportBackup(), /Ala/);
});

test("stale handles stay fenced after replacement reinstalls the previous server generation", async (t) => {
  const ctx = createTestContext(t);
  const profile = { kind: "enrolled", workspaceId: uuid(61) } as const;
  const generation = uuid(62);
  const timerVersion = uuid(63);
  const snapshot: ReplicaSnapshot = {
    generation,
    cursor: 1,
    deleted: [],
    records: [
      { kind: "timer", target: timerRef(), value: initialTimerValue(), version: timerVersion },
      ...TOOL_OWNERS.map((tool, index) => ({
        kind: "quick" as const,
        target: quickRef(tool),
        value: initialQuickValue(),
        version: uuid(70 + index),
      })),
    ],
  };
  const opened = await ctx.open(profile, { generation });
  await installSnapshot(opened, snapshot, 0);
  const stale = await ctx.open(profile);
  await eraseReplica(opened, await opened.store.getRevision());
  const fresh = await ctx.open(profile);
  await installSnapshot(fresh, snapshot, 0);
  const current = await ctx.open(profile);
  const revision = await current.store.getRevision();

  await assert.rejects(readDeliveryHead(stale), GenerationMismatchError);
  await assert.rejects(
    applyReplicaPull(stale, generation, 1, { ...snapshot, cursor: 2 }, revision),
    GenerationMismatchError,
  );
  await assert.rejects(installSnapshot(stale, snapshot, revision), GenerationMismatchError);
  await assert.rejects(stale.store.getRevision(), GenerationMismatchError);
  await assert.rejects(stale.store.read(timerRef()), GenerationMismatchError);
  await assert.rejects(
    stale.store.transact({
      fence: stale.store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: timerRef(),
          expected: timerVersion,
          value: {
            status: "stopped",
            settings: { ...initialTimerValue().settings, workMs: 70000 },
          },
        },
      ],
    }),
    GenerationMismatchError,
  );
  await assert.rejects(stale.exportBackup(), GenerationMismatchError);
  await assert.rejects(eraseReplica(stale, revision), GenerationMismatchError);
  assert.deepEqual((await current.store.read(timerRef()))?.value, initialTimerValue());
  assert.equal((await current.store.read(timerRef()))?.version, timerVersion);
});
