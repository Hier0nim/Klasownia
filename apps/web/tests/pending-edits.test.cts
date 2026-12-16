const test = require("node:test");
const assert = require("node:assert/strict");
require("fake-indexeddb/auto");

/** A complete server pull with revisions unrelated to the browser's save count. */
async function fixture() {
  const { openEnrolledPersistence } = await import("../src/app/indexed-storage.ts");
  const { splitDocuments } = await import("../src/app/teaching-documents.ts");
  const { initialWorkspace } = await import("../src/app/storage.ts");
  const binding = { workspaceId: crypto.randomUUID(), generation: 3 };
  const workspace = initialWorkspace(false);
  const entry = { id: "old:7", name: "7B", students: [{ id: "p1", name: "Ada" }] };
  workspace.classes = [entry];
  const set = { id: "set", name: "A", color: 2, demo: false, tasks: [], round: null };
  const data = { workspace, ocenomat: { activeId: set.id, machines: [set] } };
  const documents = Array.from(splitDocuments(data), ([key, contents]) => ({
    key,
    contents: ` ${contents}`,
    version: 1,
    revision: key === "index" ? 39 : 17,
  }));
  const baseline = { ...binding, cursor: 42, documents };
  const open = (options = {}) => openEnrolledPersistence(binding, options);
  const name = `klasownia-enrolled:${binding.workspaceId}`;
  return { binding, baseline, data, entry, set, open, name };
}

/** Inspect the committed stores independently of the session's in-memory state. */
async function read(name) {
  const { openDB } = await import("idb");
  const db = await openDB(name);
  try {
    return {
      documents: await db.getAll("documents"),
      serverDocuments: await db.getAll("serverDocuments"),
      revision: await db.get("snapshots", "revision"),
      base: await db.get("sync", "base"),
      batches: await db.getAll("pending"),
    };
  } finally {
    db.close();
  }
}

test("local v3 and a fresh pull neither import nor queue each other's data", async () => {
  const { openPersistence } = await import("../src/app/indexed-storage.ts");
  const { openDB } = await import("idb");
  const local = await openPersistence();
  local.workspace.state.classes[0].name = "Local";
  assert.equal(await local.workspace.save(), "saved");
  const { baseline, data, open, name } = await fixture();
  const session = await open({ baseline });
  assert.deepEqual(session.workspace.state, data.workspace);
  assert.equal(await session.workspace.save(), "saved");
  const saved = await read(name);
  assert.deepEqual(saved.batches, []);
  assert.equal(saved.revision, 1);
  assert.equal(saved.base.cursor, 42);
  for (const row of baseline.documents) {
    assert.deepEqual(
      saved.documents.find((doc) => doc.key === row.key),
      { ...row, revision: 1 },
    );
    assert.deepEqual(
      saved.serverDocuments.find((doc) => doc.key === row.key),
      row,
    );
  }
  assert.equal((await openPersistence({ name })).readable, false);
  assert.equal((await openPersistence()).workspace.state.classes[0].name, "Local");
  const db = await openDB("klasownia-app");
  try {
    assert.equal(db.version, 3);
    assert.deepEqual([...db.objectStoreNames], ["documents", "snapshots"]);
  } finally {
    db.close();
  }
});

test("reopened edits retain exact batches, original per-key bases and ordered tombstones", async () => {
  const { binding, baseline, open, name, entry } = await fixture();
  const first = await open({ baseline });
  const edited = { ...entry, name: "8A" };
  assert.equal(await first.workspace.saveClass(entry.id, entry, edited), "saved");
  const original = await read(name);
  const second = await open();
  assert.deepEqual(second.workspace.state.classes, [edited]);
  const added = { id: "new", name: "8C", students: [] };
  second.workspace.state.classes.push(added);
  assert.equal(await second.workspace.save(), "saved");
  const middle = await read(name);
  assert.equal(await second.workspace.saveClass(entry.id, edited), "saved");
  const { batches, revision, documents, base } = await read(name);
  assert.equal(revision, 4);
  assert.deepEqual(base, original.base);
  assert.deepEqual(batches.slice(0, 1), original.batches);
  assert.deepEqual(batches.slice(0, 2), middle.batches);
  assert.deepEqual(
    batches.map((batch) => batch.localRevision),
    [2, 3, 4],
  );
  assert.equal(new Set(batches.map((batch) => batch.mutationId)).size, 3);
  for (const batch of batches) {
    assert.match(
      batch.mutationId,
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
    );
    assert.equal(batch.workspaceId, binding.workspaceId);
    assert.equal(batch.generation, binding.generation);
    assert.equal(batch.baseCursor, 42);
  }
  const index = (rows) => rows.find((row) => row.key === "index").contents;
  assert.deepEqual(
    batches.map((batch) => batch.changes),
    [
      [{ key: "class:old:7", baseRevision: 17, version: 1, contents: JSON.stringify(edited) }],
      [
        { key: "class:new", baseRevision: 0, version: 1, contents: JSON.stringify(added) },
        { key: "index", baseRevision: 39, version: 1, contents: index(middle.documents) },
      ],
      [
        { key: "index", baseRevision: 39, version: 1, contents: index(documents) },
        { key: "class:old:7", baseRevision: 17, deleted: true },
      ],
    ],
  );
  assert.deepEqual((await open()).workspace.state.classes, [added]);
});

test("the original server rows survive successive edits, deletion and offline reopen outside backups", async () => {
  const { open, baseline, name, entry } = await fixture();
  const session = await open({ baseline });
  const first = { ...entry, name: "8A" };
  const next = { ...entry, name: "9A" };
  assert.equal(await session.workspace.saveClass(entry.id, entry, first), "saved");
  assert.equal(await session.workspace.saveClass(entry.id, first, next), "saved");
  const reopened = await open();
  assert.equal(await reopened.workspace.saveClass(entry.id, next), "saved");
  const offline = await open();
  assert.deepEqual((await offline.exportBackup()).workspace.classes, []);
  const { serverDocuments, batches } = await read(name);
  assert.deepEqual(
    batches.map(
      (batch) => batch.changes.find((change) => change.key === "class:old:7").baseRevision,
    ),
    [17, 17, 17],
  );
  for (const row of baseline.documents)
    assert.deepEqual(
      serverDocuments.find((doc) => doc.key === row.key),
      row,
    );
});

test("a failed pending insert rolls back document deletion, index and revision before notifying", async () => {
  const { open, baseline, name, set } = await fixture();
  let changes = 0;
  const session = await open({ baseline, onChange: () => changes++ });
  const before = await read(name);
  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (...args) {
    if (this.name === "pending") throw new DOMException("Quota", "QuotaExceededError");
    return add.apply(this, args);
  };
  try {
    assert.equal(await session.cabinet.saveSet(set.id, set), "unavailable");
  } finally {
    IDBObjectStore.prototype.add = add;
  }
  assert.equal(changes, 0);
  assert.deepEqual(await read(name), before);
  assert.equal(await session.cabinet.saveSet(set.id, set), "saved");
  assert.equal(changes, 1);
  assert.deepEqual((await read(name)).batches[0].changes[1], {
    key: "cabinet:set",
    baseRevision: 17,
    deleted: true,
  });
});

test("stale tabs cannot overwrite edits but can commit an unrelated item to the right workspace", async () => {
  const { open, baseline, name, set, entry } = await fixture();
  const other = await fixture();
  await other.open({ baseline: other.baseline });
  const first = await open({ baseline });
  const stale = await open();
  const updated = { ...entry, name: "8A" };
  assert.equal(await first.workspace.saveClass(entry.id, entry, updated), "saved");
  assert.equal(await stale.workspace.save(), "stale");
  assert.equal(await stale.workspace.saveClass(entry.id, entry), "stale");
  assert.equal(await stale.cabinet.saveSet(set.id, set, { ...set, name: "B" }), "saved");
  assert.deepEqual(
    (await read(name)).batches.map((batch) => batch.changes.map((edit) => edit.key)),
    [["class:old:7"], ["cabinet:set"]],
  );
  assert.deepEqual((await open()).workspace.state.classes, [updated]);
  assert.deepEqual((await read(other.name)).batches, []);
  assert.deepEqual((await other.open()).workspace.state.classes, [entry]);
});

test("enrolled exports contain teaching data only and ordinary restore cannot replace pending work", async () => {
  const { open, baseline, name, data } = await fixture();
  const session = await open({ baseline });
  session.workspace.state.classes[0].name = "Edited";
  assert.equal(await session.workspace.save(), "saved");
  const before = await read(name);
  assert.equal(await session.restore({ ...data, savedAt: Date.now() }), "unavailable");
  assert.deepEqual(await read(name), before);
  const backup = await session.exportBackup();
  assert.deepEqual(backup, {
    format: "klasownia",
    version: 1,
    savedAt: backup.savedAt,
    workspace: session.workspace.state,
    ocenomat: data.ocenomat,
  });
});

test("opening requires an existing matching binding and installation never overwrites it", async () => {
  const { openEnrolledPersistence } = await import("../src/app/indexed-storage.ts");
  const { open, baseline, binding, name, entry } = await fixture();
  await assert.rejects(open());
  const session = await open({ baseline });
  assert.equal(await session.workspace.saveClass(entry.id, entry), "saved");
  const before = await read(name);
  await assert.rejects(open({ baseline }));
  await assert.rejects(openEnrolledPersistence({ ...binding, generation: 4 }));
  assert.deepEqual(await read(name), before);
  const { openDB } = await import("idb");
  const db = await openDB(name);
  try {
    await db.delete("sync", "base");
  } finally {
    db.close();
  }
  assert.equal(await session.workspace.save(), "unavailable");
  await assert.rejects(open());
  await assert.rejects(open({ baseline }));
  assert.deepEqual((await read(name)).batches, before.batches);
});

test("an already open tab cannot read or append after its binding changes", async () => {
  const { open, baseline, name, entry } = await fixture();
  const session = await open({ baseline });
  const before = await read(name);
  const { openDB } = await import("idb");
  const db = await openDB(name);
  try {
    await db.put("sync", { ...before.base, generation: 4 }, "base");
  } finally {
    db.close();
  }
  await assert.rejects(session.exportBackup());
  assert.equal(await session.workspace.saveClass(entry.id, entry), "unavailable");
  const after = await read(name);
  assert.deepEqual(after.documents, before.documents);
  assert.deepEqual(after.batches, []);
});

for (const field of ["theme", "preferences"]) {
  test(`installation rejects a populated class carrying ${field}`, async () => {
    const { open, baseline, entry } = await fixture();
    const row = baseline.documents.find((doc) => doc.key === `class:${entry.id}`);
    row.contents = JSON.stringify({
      ...entry,
      [field]: field === "theme" ? "dark" : { theme: "dark" },
    });
    await assert.rejects(open({ baseline }));
    await assert.rejects(open());
  });
}

for (const [label, corrupt] of Object.entries({
  "foreign workspace": (b) => (b.workspaceId = crypto.randomUUID()),
  "wrong generation": (b) => b.generation++,
  "unsafe cursor": (b) => (b.cursor = Number.MAX_SAFE_INTEGER + 1),
  "future revision": (b) => (b.documents[0].revision = 43),
  "duplicate key": (b) => b.documents.push(b.documents[0]),
  "missing record": (b) => b.documents.shift(),
  tombstone: (b) => (b.documents[0].deleted = true),
  "broken JSON": (b) => (b.documents[0].contents = "{"),
  "unsupported version": (b) => (b.documents[0].version = 2),
})) {
  test(`installation rejects ${label} without seeding a workspace`, async () => {
    const { open, baseline } = await fixture();
    corrupt(baseline);
    await assert.rejects(open({ baseline }));
    await assert.rejects(open());
  });
}
