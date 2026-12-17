const test = require("node:test");
const assert = require("node:assert/strict");
const { rosterFixture } = require("./snapshot.cts");

/** Inspect the stores independently of the tab's optimistic view. */
async function stored(scope) {
  const { openDB } = await import("idb");
  const db = await openDB(`klasownia-enrolled:${scope.enrollmentId}`);
  try {
    return {
      documents: await db.getAll("documents"),
      revision: await db.get("snapshots", "revision"),
      base: await db.get("sync", "base"),
      pending: await db.getAll("pending"),
    };
  } finally {
    db.close();
  }
}

test("a populated local v3 save and two enrolled workspaces stay independent", async () => {
  const { openPersistence } = await import("../../src/app/indexed-storage.ts");
  const local = await openPersistence();
  local.workspace.state.classes[0].name = "Local";
  assert.equal(await local.workspace.save(), "saved");
  const { writer, edit, open, scope } = await rosterFixture();
  const other = await rosterFixture();
  assert.equal(await writer.workspace.save(), "saved");
  assert.equal((await writer.sync.read()).revision, 1);
  assert.equal(await edit(writer, { p0: "Ola" }), "saved");
  assert.equal((await open()).workspace.state.classes[0].students[0].name, "Ola");
  assert.equal((await other.open()).workspace.state.classes[0].students[0].name, "Ala");
  assert.equal((await other.writer.sync.read()).first, undefined);
  assert.equal(
    (await openPersistence({ name: `klasownia-enrolled:${scope.enrollmentId}` })).readable,
    false,
  );
  assert.equal((await openPersistence()).workspace.state.classes[0].name, "Local");
  const { openDB } = await import("idb");
  const db = await openDB("klasownia-app");
  try {
    assert.equal(db.version, 3);
    assert.deepEqual([...db.objectStoreNames], ["documents", "snapshots"]);
  } finally {
    db.close();
  }
});

test("a failed pending insert rolls back the edit and revision before notifying", async (t) => {
  let changes = 0;
  const { writer, edit, scope } = await rosterFixture(() => changes++);
  const before = await stored(scope);
  const add = IDBObjectStore.prototype.add;
  const failure = t.mock.method(IDBObjectStore.prototype, "add", function (...args) {
    if (this.name === "pending") throw new DOMException("Quota", "QuotaExceededError");
    return add.apply(this, args);
  });
  assert.equal(await edit(writer, { p0: "Ola" }), "unavailable");
  assert.equal(changes, 0);
  assert.deepEqual(await stored(scope), before);
  failure.mock.restore();
  assert.equal(await edit(writer, { p0: "Ola" }), "saved");
  assert.equal(changes, 1);
});

test("an enrolled export excludes sync state and local restore cannot overwrite pending work", async () => {
  const { writer, edit, open, scope, initial } = await rosterFixture();
  assert.equal(await edit(writer, { p0: "Ola" }), "saved");
  const before = await stored(scope);
  assert.equal(await writer.restore({ ...initial.data, savedAt: Date.now() }), "unavailable");
  const tab = await open();
  assert.deepEqual(await stored(scope), before);
  const backup = await tab.exportBackup();
  assert.deepEqual(backup, {
    format: "klasownia",
    version: 1,
    savedAt: backup.savedAt,
    workspace: tab.workspace.state,
    ocenomat: initial.data.ocenomat,
  });
});

test("a lost browser binding fences writes even if revocation could not clear IndexedDB", async () => {
  const { openReplica } = await import("../../src/app/indexed-storage.ts");
  const { edit, scope } = await rosterFixture();
  let current = true;
  const tab = await openReplica(scope, undefined, undefined, () => current);
  const before = await stored(scope);
  current = false;
  assert.equal(await edit(tab, { p0: "Ola" }), "stale");
  assert.deepEqual(await stored(scope), before);
});

for (const missing of [true, false]) {
  test(`a ${missing ? "missing" : "changed"} binding fences reads, appends and reinstallation`, async () => {
    const { openReplica } = await import("../../src/app/indexed-storage.ts");
    const { openDB } = await import("idb");
    const { writer, edit, scope, initial, open } = await rosterFixture();
    await assert.rejects(openReplica({ ...scope, enrollmentId: crypto.randomUUID() }));
    await assert.rejects(openReplica({ ...scope, generation: 1 }));
    assert.equal(await edit(writer, { p0: "Ola" }), "saved");
    const before = await stored(scope);
    const db = await openDB(`klasownia-enrolled:${scope.enrollmentId}`);
    try {
      if (missing) await db.delete("sync", "base");
      else await db.put("sync", { ...before.base, generation: 1 }, "base");
    } finally {
      db.close();
    }
    await assert.rejects(open());
    await assert.rejects(openReplica(scope, undefined, initial));
    await assert.rejects(writer.exportBackup());
    assert.equal(await edit(writer, { p1: "Jan" }), "unavailable");
    const after = await stored(scope);
    assert.deepEqual(after.documents, before.documents);
    assert.deepEqual(after.pending, before.pending);
  });
}
