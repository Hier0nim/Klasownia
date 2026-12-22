const test: typeof import("node:test").test = require("node:test");
const assert: typeof import("node:assert/strict") = require("node:assert/strict");

const page = "https://example.org/school/index.html?other=1#/cyk";
const id = "250f13b9-f845-4ee2-8437-f216d81ee431";
const url = `https://example.org/school/#/dolacz/${id}`;

test("a public invitation uses only the app directory and the ID fragment", async () => {
  const { invitationUrl, invitationFromUrl } =
    await import("../../../src/features/sync/pairing/invitation.ts");
  assert.equal(invitationUrl(id, page), url);
  assert.equal(invitationFromUrl(url, page), id);
});
for (const value of [
  "123456",
  url + "?code=123456",
  url.replace("school/", ""),
  url.replace("example.org", "elsewhere.example.org"),
  url.replace(id, "00000000-0000-0000-0000-000000000000"),
  url.replace("school/", "school/../school/"),
  url.replace("https:", "http:"),
  url.replace("#", "?foo=bar#"),
]) {
  test(`ignore a foreign or malformed invitation: ${value}`, async () => {
    const { invitationFromUrl } = await import("../../../src/features/sync/pairing/invitation.ts");
    assert.equal(invitationFromUrl(value, page), undefined);
  });
}

test("the offline scanner fallback can read a generated invitation", async () => {
  const { decodeFrame } = await import("../../../src/features/sync/pairing/decoder.ts");
  const { default: qrcode } = await import("qrcode-generator");
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const size = qr.getModuleCount();
  const width = (size + 8) * 6;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < size * 6; y++)
    for (let x = 0; x < size * 6; x++) {
      if (qr.isDark(Math.floor(y / 6), Math.floor(x / 6))) {
        const start = ((y + 24) * width + x + 24) * 4;
        data.fill(0, start, start + 3);
      }
    }
  assert.equal(decodeFrame({ width, height: width, data, colorSpace: "srgb" }), url);
});
