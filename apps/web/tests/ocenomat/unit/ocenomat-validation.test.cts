const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

const original = "https://example.org/zadanie";

async function restored() {
  const { createBackup } = await import("../../../src/app/backup.ts");
  const { initialWorkspace } = await import("../../../src/app/storage.ts");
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
  return { file, contents, set };
}

test("edits and every import validate links with the encoder", async (t) => {
  const { contents, set } = await restored();
  const { parseBackup } = await import("../../../src/app/backup.ts");
  const { validURL } = await import("../../../src/features/ocenomat/model.ts");
  const { default: qr } = await import("qrcode-generator");
  const encode = t.mock.method(qr, "stringToBytes");
  assert.equal(validURL(original), true);
  parseBackup(contents);
  parseBackup(contents);
  assert.equal(encode.mock.callCount(), 3);

  const changed = structuredClone(set);
  changed.tasks[0].url += "?nowe";
  assert.ok(validURL(changed.tasks[0].url));
  assert.ok(validURL(original));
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
    const { parseBackup } = await import("../../../src/app/backup.ts");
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
  test(`imports reject tasks with ${label}`, async () => {
    const { set, file } = await restored();
    const { parseBackup } = await import("../../../src/app/backup.ts");
    const changed = structuredClone(set);
    Object.assign(changed.tasks[0], patch);
    assert.throws(() =>
      parseBackup(JSON.stringify({ ...file, ocenomat: { ...file.ocenomat, machines: [changed] } })),
    );
  });
}
