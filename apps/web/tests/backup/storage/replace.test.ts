import test from "node:test";
import assert from "node:assert/strict";
import { observeGroup, removeGuest } from "../../../src/features/participants/index.ts";
import { createTestContext } from "../../support/storage/store.ts";
import { installIdbFaultInjector } from "../../support/storage/indexed-db.ts";
import { profileRef, scopeRef, uuid } from "../../support/records.ts";
import { seedGroup, setDraw } from "../../support/storage/participants.ts";

test("replace installs a backup over populated data and invalidates old guards", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(600) });
  const sourceGroup = uuid(601);
  const member = uuid(602);
  const guest = uuid(603);
  await seedGroup(source.store, {
    groupId: sourceGroup,
    members: [{ id: member, displayName: "Ala", label: 1 }],
    guests: [{ id: guest, displayName: "Gość", label: 2 }],
  });
  await setDraw(source.store, sourceGroup, {
    status: "realized",
    winnerId: guest,
    drawnIds: [guest],
    queue: [member],
    noRepeat: 1,
  });
  await removeGuest(source.store, await observeGroup(source.store, sourceGroup), guest);
  const text = await source.exportBackup();

  const destination = await ctx.open();
  const oldGroup = uuid(610);
  const oldMember = uuid(611);
  await seedGroup(destination.store, {
    groupId: oldGroup,
    members: [{ id: oldMember, displayName: "Ola", label: 1 }],
  });
  const oldSnapshot = await observeGroup(destination.store, oldGroup);
  const revision = await destination.store.getRevision();
  const fence = destination.store.fence;
  const preview = destination.previewBackup(text);
  assert.equal(preview.groups, 1);
  assert.equal(preview.people, 1);
  await preview.replace(revision);

  assert.equal(await destination.store.getRevision(), revision + 1);
  assert.equal(destination.store.fence, fence);
  assert.equal(await destination.exportBackup(), text);
  assert.equal(
    (await observeGroup(destination.store, sourceGroup)).profiles.get(member)?.value.displayName,
    "Ala",
  );
  const oldState = await destination.store.observe([scopeRef(oldGroup)]);
  assert.deepEqual(
    oldState.records.map((row) => row.status),
    ["deleted"],
  );
  await assert.rejects(
    destination.store.transact({
      fence: oldSnapshot.fence,
      guards: oldSnapshot.guards.filter((guard) => guard.target.kind !== "scope"),
      changes: [
        {
          op: "put",
          target: scopeRef(oldGroup),
          expected: oldSnapshot.scope.version,
          value: { scope: "class", tool: null },
        },
      ],
    }),
    { name: "GuardConflictError" },
  );
  await assert.rejects(
    seedGroup(destination.store, {
      groupId: oldGroup,
      members: [{ id: uuid(612), displayName: "Nowa", label: 1 }],
    }),
    { name: "GuardConflictError" },
  );
  const removed = await destination.store.observe([profileRef(sourceGroup, guest)]);
  assert.deepEqual(
    removed.records.map((row) => row.status),
    ["deleted"],
  );
});

test("replace rejects a stale revision without changing the destination", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(620) });
  const sourceGroup = uuid(621);
  await seedGroup(source.store, {
    groupId: sourceGroup,
    members: [{ id: uuid(622), displayName: "Ala", label: 1 }],
  });
  const text = await source.exportBackup();

  const destination = await ctx.open();
  await seedGroup(destination.store, {
    groupId: uuid(630),
    members: [{ id: uuid(631), displayName: "Ola", label: 1 }],
  });
  const revision = await destination.store.getRevision();
  const preview = destination.previewBackup(text);
  await seedGroup(destination.store, {
    groupId: uuid(632),
    members: [{ id: uuid(633), displayName: "Jan", label: 1 }],
  });
  const current = await destination.store.getRevision();
  assert.notEqual(current, revision);
  const currentBackup = await destination.exportBackup();
  await assert.rejects(preview.replace(revision), /revision/i);
  assert.equal(await destination.store.getRevision(), current);
  assert.equal(await destination.exportBackup(), currentBackup);
  for (const invalid of [-1, 1.5, Number.NaN]) {
    await assert.rejects(preview.replace(invalid), { name: "ValidationError" });
  }
  await preview.replace(current);
  assert.equal(await destination.store.getRevision(), current + 1);
  assert.equal(await destination.exportBackup(), text);
  assert.equal(await destination.store.read(scopeRef(uuid(630))), undefined);
});

test("preview rejects malformed backups before replacement", async (t) => {
  const ctx = createTestContext(t);
  const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(640) });
  await seedGroup(source.store, {
    groupId: uuid(641),
    members: [{ id: uuid(642), displayName: "Ala", label: 1 }],
  });
  const text = await source.exportBackup();

  const destination = await ctx.open();
  await seedGroup(destination.store, {
    groupId: uuid(650),
    members: [{ id: uuid(651), displayName: "Ola", label: 1 }],
  });
  const before = await destination.exportBackup();
  const revision = await destination.store.getRevision();

  assert.throws(() => destination.previewBackup("{"));
  const missingTimer = JSON.parse(text);
  missingTimer.records = missingTimer.records.filter(
    (row: { target: { kind: string } }) => row.target.kind !== "timer",
  );
  assert.throws(() => destination.previewBackup(JSON.stringify(missingTimer)), {
    name: "ValidationError",
  });
  const duplicate = JSON.parse(text);
  duplicate.records.push(duplicate.records[0]);
  assert.throws(() => destination.previewBackup(JSON.stringify(duplicate)), {
    name: "ValidationError",
  });
  assert.equal(await destination.store.getRevision(), revision);
  assert.equal(await destination.exportBackup(), before);
});

test("replace rolls back every record, tombstone and revision on a write failure", async (t) => {
  const ctx = createTestContext(t);
  const fault = installIdbFaultInjector();
  try {
    const source = await ctx.open({ kind: "enrolled", workspaceId: uuid(660) });
    const sourceGroup = uuid(661);
    await seedGroup(source.store, {
      groupId: sourceGroup,
      members: [{ id: uuid(662), displayName: "Ala", label: 1 }],
    });
    const text = await source.exportBackup();

    const destination = await ctx.open();
    const oldGroup = uuid(670);
    await seedGroup(destination.store, {
      groupId: oldGroup,
      members: [{ id: uuid(671), displayName: "Ola", label: 1 }],
    });
    const before = await destination.exportBackup();
    const oldSnapshot = await observeGroup(destination.store, oldGroup);
    const revision = await destination.store.getRevision();
    const preview = destination.previewBackup(text);

    fault.setFailure({
      store: "meta",
      method: "put",
      error: new DOMException("Full", "QuotaExceededError"),
    });
    await assert.rejects(preview.replace(revision), { name: "QuotaExceededError" });
    fault.setFailure(null);

    assert.equal(await destination.store.getRevision(), revision);
    assert.equal(await destination.exportBackup(), before);
    assert.deepEqual(await observeGroup(destination.store, oldGroup), oldSnapshot);
    assert.equal(await destination.store.read(scopeRef(sourceGroup)), undefined);

    await preview.replace(revision);
    assert.equal(await destination.store.getRevision(), revision + 1);
    assert.equal(await destination.exportBackup(), text);
    assert.equal(await destination.store.read(scopeRef(oldGroup)), undefined);
  } finally {
    fault.restore();
  }
});
