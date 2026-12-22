const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

for (const [header, expected] of [
  ["17", 17000],
  ["Thu, 01 Jan 1970 00:01:01 GMT", 61000],
  ["0", undefined],
  ["-1", undefined],
  ["invalid", undefined],
  [null, undefined],
] as const) {
  test(`Retry-After ${header} yields ${expected ?? "no invented deadline"}`, async () => {
    const { retryDeadline } = await import("../../../src/features/sync/shared/deadlines.ts");
    assert.equal(retryDeadline(header, 0), expected);
  });
}

for (const [now, text] of [
  [0, "1:01"],
  [1, "1:00"],
  [60000, "0:01"],
  [60001, "0:00"],
  [75000, "0:00"],
] as const) {
  test(`a 60001 ms deadline shows ${text} after ${now} ms`, async () => {
    const { clockText, secondsLeft } =
      await import("../../../src/features/sync/shared/deadlines.ts");
    assert.equal(clockText(secondsLeft(60001, now)), text);
  });
}
