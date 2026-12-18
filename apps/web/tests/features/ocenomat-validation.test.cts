const test = require("node:test");
const assert = require("node:assert/strict");
require("fake-indexeddb/auto");

const original = "https://example.org/zadanie";

/** Start with a restored set and keep the original file for repeat imports. */
async function restored() {
  const { openPersistence } = await import("../../src/app/indexed-storage.ts");
  const { createBackup, parseBackup } = await import("../../src/app/backup.ts");
  const { initialWorkspace } = await import("../../src/app/storage.ts");
  const name = crypto.randomUUID();
  const session = await openPersistence({ name });
  const set = {
    id: "cabinet",
    name: "Zadania",
    color: 1,
    demo: false,
    tasks: [{ id: "one", title: "", url: original }],
    round: null,
  };
  const file = createBackup(initialWorkspace(true), { activeId: set.id, machines: [set] });
  const contents = JSON.stringify(file);
  assert.equal(await session.restore(parseBackup(contents)), "saved");
  const reopened = await openPersistence({ name });
  assert.equal(reopened.damaged, null);
  return { reopened, file, contents, set };
}

test("document reads reuse exact links but edits and every import encode them", async (t) => {
  const { reopened, file, contents, set } = await restored();
  const { parseBackup } = await import("../../src/app/backup.ts");
  const { validURL } = await import("../../src/features/ocenomat/model.ts");
  const { default: qr } = await import("qrcode-generator");
  const encode = t.mock.method(qr, "stringToBytes");
  reopened.workspace.state.timer.work++;
  assert.equal(await reopened.workspace.save(), "saved");
  assert.deepEqual((await reopened.exportBackup()).ocenomat, file.ocenomat);
  assert.equal(encode.mock.callCount(), 0);
  assert.equal(validURL(original), true);
  parseBackup(contents);
  parseBackup(contents);
  assert.equal(encode.mock.callCount(), 3);

  const changed = structuredClone(set);
  changed.tasks[0].url += "?nowe";
  const { saveSet } = reopened.cabinet;
  assert.equal(await saveSet(set.id, set, changed), "saved");
  assert.equal(await saveSet(set.id, changed, set), "saved");
  assert.deepEqual(
    encode.mock.calls.slice(3).map((call) => call.arguments[0]),
    [changed.tasks[0].url, original],
  );
});

const prefix = "https://example.org/";
const capacity = prefix + "ą".repeat(1155) + "a";
for (const [label, url] of [
  ["1800 UTF-16 units", prefix.padEnd(1800, "x")],
  ["2331 UTF-8 bytes", capacity],
]) {
  test(`imports accept a link with ${label}`, async () => {
    const { file, set } = await restored();
    const { parseBackup } = await import("../../src/app/backup.ts");
    set.tasks[0].url = url;
    assert.deepEqual(parseBackup(JSON.stringify(file)).ocenomat, file.ocenomat);
  });
}

for (const [label, patch] of [
  ["credentials", { url: "https://user:pass@example.org/" }],
  ["invalid scheme", { url: "javascript:alert(1)" }],
  ["1801 UTF-16 units", { url: prefix.padEnd(1801, "x") }],
  ["2332 UTF-8 bytes", { url: capacity + "a" }],
  ["invalid task ID", { id: "" }],
  ["invalid title", { title: null }],
]) {
  test(`a restored task survives rejected edits and imports with ${label}`, async () => {
    const { reopened, set, file } = await restored();
    const { parseBackup } = await import("../../src/app/backup.ts");
    const changed = structuredClone(set);
    Object.assign(changed.tasks[0], patch);
    assert.throws(() =>
      parseBackup(JSON.stringify({ ...file, ocenomat: { ...file.ocenomat, machines: [changed] } })),
    );
    assert.equal(await reopened.cabinet.saveSet(set.id, set, changed), "unavailable");
    assert.deepEqual(reopened.cabinet.state, file.ocenomat);
    assert.deepEqual((await reopened.exportBackup()).ocenomat, file.ocenomat);
  });
}
