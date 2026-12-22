const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

const web = "https://klasownia.pl";
const api = "https://api.klasownia.pl";
const rehearsal = "https://localhost:58440";
const localApi = "https://localhost:58439";
const dev = "https://localhost:5174";

for (const [scenario, page, configured, expected] of [
  ["default public build", web, undefined, api],
  ["public site ignores test settings", web, localApi, api],
  ["public API cannot be redirected", web, `${api}.example`, api],
  ["HTTPS rehearsal", rehearsal, localApi, localApi],
  ["dev proxy", dev, undefined, dev],
  ["localhost never uses the public API", rehearsal, api, rehearsal],
  ["localhost ignores insecure overrides", rehearsal, "http://localhost:58439", rehearsal],
  ["ordinary browser preview", "http://localhost:4179", localApi, ""],
  ["other site", `${web}.example`, api, ""],
  ["other web port", `${web}:444`, api, ""],
  ["insecure site", "http://klasownia.pl", api, ""],
  ["numeric page address", "https://127.0.0.1:5174", dev, ""],
] as const) {
  test(`${scenario}: ${expected || "sync disabled"}`, async () => {
    const { syncApiOrigin } = await import("../../../src/features/sync/transport/origin.ts");
    assert.equal(syncApiOrigin(page, configured), expected);
  });
}
