const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

const web = "https://klasownia.pl";
const api = "https://api.klasownia.pl";
const rehearsal = "https://localhost:58440";
const localApi = "https://localhost:58439";
const dev = "https://localhost:5174";

for (const [scenario, page, configured, production, expected] of [
  ["explicit production pair", web, api, true, api],
  ["HTTPS rehearsal", rehearsal, localApi, true, localApi],
  ["dev proxy", dev, dev, false, dev],
  ["missing API", web, undefined, true, ""],
  ["development build on public origin", web, api, false, ""],
  ["ordinary browser preview", "http://localhost:4179", api, true, ""],
  ["HTTPS preview with public API", rehearsal, api, true, ""],
  ["public site with local API", web, localApi, true, ""],
  ["other site", `${web}.example`, api, true, ""],
  ["other web port", `${web}:444`, api, true, ""],
  ["insecure site", "http://klasownia.pl", api, true, ""],
  ["insecure API", web, "http://api.klasownia.pl", true, ""],
  ["other API", web, `${api}.example`, true, ""],
  ["API with path", web, `${api}/api`, true, ""],
  ["insecure local API", rehearsal, "http://localhost:58439", true, ""],
  ["numeric page address", "https://127.0.0.1:5174", dev, false, ""],
  ["numeric API address", rehearsal, "https://127.0.0.1:58439", true, ""],
] as const) {
  test(`${scenario}: ${expected || "sync disabled"}`, async () => {
    const { syncApiOrigin } = await import("../../../src/features/sync/transport/origin.ts");
    assert.equal(syncApiOrigin(page, configured, production), expected);
  });
}
