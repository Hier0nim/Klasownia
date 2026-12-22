import { expect, test, type Page } from "@playwright/test";
import { decodeFrame } from "../../../src/features/sync/pairing/decoder.ts";
import { shareClassroom } from "./classroom.ts";
import { WorkspacePage } from "../../support/browser/workspace-page.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

async function open(page: Page) {
  await page.bringToFront();
  await page.goto("/school/");
  await page.getByTestId("data-open").click();
  await expect(page.getByTestId("data-heading")).toBeFocused();
}

async function readQr(page: Page) {
  const frame = await page.getByTestId("sync-qr").evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    const width = (canvas.width = canvas.height = img.naturalWidth);
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0);
    return { width, pixels: Array.from(context.getImageData(0, 0, width, width).data) };
  });
  const url = decodeFrame({
    width: frame.width,
    height: frame.width,
    colorSpace: "srgb",
    data: new Uint8ClampedArray(frame.pixels),
  });
  expect(url).toMatch(/^https:\/\/localhost:\d+\/school\/#\/dolacz\/[\da-f-]{36}$/);
  return url!;
}

for (const method of ["QR", "PIN"] as const) {
  test(`${method}: the origin reviews and approves before either device connects`, async ({
    page,
    browser,
  }) => {
    const other = await browser.newPage({ viewport: { width: 320, height: 640 } });
    const transfers: string[] = [];
    try {
      for (const device of [page, other]) {
        device.on("request", (request) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith("/api/sync") && (path !== "/api/sync/" || request.method() !== "GET"))
            transfers.push(path);
        });
        await open(device);
      }
      await other.getByTestId("sync-add-device").click();
      await expect(other.getByTestId("sync-qr")).toBeVisible();
      await expect(other.getByTestId("sync-comparison")).toHaveCount(0);
      await expect(other.getByTestId("sync-code")).toHaveCount(0);
      if (method === "QR") {
        const url = await readQr(other);
        await page.getByTestId("data-close").click();
        await page.goto(url);
        await page.getByTestId("sync-scan-request").click();
        await expect(page).not.toHaveURL(/dolacz/);
      } else {
        await other.getByTestId("sync-use-code").click();
        await expect(other.getByTestId("sync-qr")).toHaveCount(0);
        await expect(other.getByTestId("sync-code")).toBeFocused();
        await other.getByTestId("sync-device-name-input").fill("Tablet");
        await page.getByTestId("sync-pair-start").click();
        await expect(page.getByTestId("sync-scan")).toBeVisible();
        await expect(page.getByTestId("sync-qr")).toHaveCount(0);
        const code = await page.getByTestId("sync-pin").innerText();
        await other.getByTestId("sync-code").fill(code);
        await other.getByTestId("sync-join").click();
      }
      await expect(other.getByTestId("sync-comparison")).toBeVisible({ timeout: 15000 });
      await expect(other.getByTestId("sync-qr")).toHaveCount(0);
      const comparison = await other.getByTestId("sync-comparison").innerText();
      await expect(page.getByTestId("sync-comparison")).toHaveText(comparison, { timeout: 10000 });
      if (method === "PIN") await expect(page.getByTestId("data-dialog")).toContainText("Tablet");
      await expect(other.getByTestId("sync-approve")).toHaveCount(0);
      if (method === "QR")
        await page.route("**/api/auth/devices", (route) => route.abort(), { times: 1 });
      await page.getByTestId("sync-approve").click();
      if (method === "QR") await page.getByTestId("sync-resume").click();
      for (const device of [page, other])
        await expect(device.getByTestId("sync-devices")).toBeVisible({ timeout: 10000 });
      await expect(other.getByTestId("sync-key")).toHaveCount(0);
      await expect(other.getByTestId("sync-pair-start")).toHaveCount(0);
      expect(transfers).toEqual([]);
      test.setTimeout(150000);
      if (method === "PIN") {
        await shareClassroom(page, other);
        await page.bringToFront();
        const intact = new WorkspacePage(page);
        const profileCount = async () =>
          nativeRecords(await intact.downloadBackup())("profile").length;
        const before = await profileCount();
        expect(before).toBeGreaterThan(0);
        await page.getByTestId("data-open").click();
        await page.getByTestId("sync-logout").click();
        await expect(page.getByTestId("sync-logout-confirm")).toBeEnabled();
        await page.evaluate(() => {
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
            if (key === "klasownia-logout") {
              Storage.prototype.setItem = original;
              (window as Window & { injected?: boolean }).injected = true;
              throw new DOMException("Test marker failure", "QuotaExceededError");
            }
            return original.call(this, key, value);
          };
        });
        await page.getByTestId("sync-logout-confirm").click();
        await expect
          .poll(() => page.evaluate(() => (window as Window & { injected?: boolean }).injected))
          .toBe(true);
        await expect(page.getByTestId("sync-message")).toBeVisible();
        await page.reload();
        await page.getByTestId("data-open").click();
        await expect(page.getByTestId("sync-logout")).toBeVisible();
        await expect(page.getByTestId("sync-add-device")).toHaveCount(0);
        await page.getByTestId("data-close").click();
        expect(await profileCount()).toBe(before);
        await other.bringToFront();
        await other.getByTestId("data-open").click();
        await other.context().setOffline(true);
        await other.getByTestId("sync-logout").click();
        await other.getByTestId("sync-logout-confirm").click();
        await expect(other.getByTestId("data-close")).toHaveCount(0);
        await other.getByTestId("data-open").click();
        await expect(other.getByTestId("sync-add-device")).toBeVisible();
        await other.context().setOffline(false);
        await page.bringToFront();
        await page.getByTestId("data-open").click();
        await expect
          .poll(
            async () => {
              await page.getByTestId("sync-devices").click();
              await expect(page.getByTestId("sync-current")).toBeVisible();
              const count = await page.getByTestId("sync-device").count();
              await page.getByTestId("data-back").click();
              return count;
            },
            { timeout: 25000, intervals: [1000, 3000, 5000] },
          )
          .toBe(1);
        return;
      }
      await page.getByTestId("sync-devices").click();
      await expect(page.getByTestId("sync-device")).toHaveCount(2);
      await page.getByTestId("data-back").click();
      await page.getByTestId("sync-resume").click();
      expect(transfers).toEqual([]);
      await page.getByTestId("sync-empty").click();
      await expect(page.getByTestId("data-close")).toHaveCount(0);
      await other.bringToFront();
      await other.getByTestId("sync-switch").click({ timeout: 15000 });
      await expect(other.getByTestId("data-close")).toHaveCount(0);
      const peer = new WorkspacePage(other);
      expect(nativeRecords(await peer.downloadBackup())("scope")).toEqual([]);
      await page.bringToFront();
      await page.getByTestId("data-open").click();
      await page.getByTestId("sync-devices").click();
      await page.getByTestId("sync-revoke").click();
      const revoked = other.waitForEvent("load", { timeout: 20000 });
      await page.getByTestId("sync-revoke-confirm").click();
      await expect(page.getByTestId("sync-device")).toHaveCount(1);
      await other.bringToFront();
      await revoked;
      expect(nativeRecords(await peer.downloadBackup())("scope")).toHaveLength(1);

      // Leaving a stalled preflight check must release the account lock for logout.
      await page.bringToFront();
      await page.getByTestId("sync-rename").click();
      await page.getByTestId("sync-rename-input").fill("Biuro");
      await page.route("**/api/auth/devices", () => {}, { times: 1 });
      const preflight = page.waitForRequest("**/api/auth/devices");
      await page.getByTestId("sync-rename-save").click();
      await preflight;
      await page.getByTestId("data-back").click();
      await page.route("**/api/auth/devices", () => {}, { times: 1 });
      const deviceList = page.waitForRequest("**/api/auth/devices");
      await page.getByTestId("sync-devices").click();
      await deviceList;
      await page.getByTestId("data-close").click();
      // The account status request may hang even while the browser reports being online.
      await page.route("**/api/sync/", () => {}, { times: 1 });
      const status = page.waitForRequest("**/api/sync/");
      await page.getByTestId("data-open").click();
      await status;
      await page.getByTestId("sync-logout").click();
      await expect(page.getByTestId("sync-logout-confirm")).toBeEnabled();
      await page.getByTestId("sync-logout-confirm").click();
      await expect(page.getByTestId("data-close")).toHaveCount(0);
      await page.getByTestId("data-open").click();
      await expect(page.getByTestId("sync-add-device")).toBeVisible();
    } finally {
      await other.close();
    }
  });
}

test("the origin can scan a camera frame and reject the request", async ({ page, browser }) => {
  const other = await browser.newPage();
  try {
    await open(other);
    await other.getByTestId("sync-add-device").click();
    await expect(other.getByTestId("sync-qr")).toBeVisible();
    const src = await other.getByTestId("sync-qr").getAttribute("src");
    await open(page);
    await page.evaluate((src) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const image = new Image();
        image.src = src!;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = image.naturalWidth;
        const stream = canvas.captureStream(10);
        const draw = () => {
          if (!stream.active) return;
          canvas.getContext("2d")!.drawImage(image, 0, 0);
          requestAnimationFrame(draw);
        };
        draw();
        return stream;
      };
    }, src);
    await page.getByTestId("sync-pair-start").click();
    await page.getByTestId("sync-scan").click();
    await page.getByTestId("sync-reject").click({ timeout: 10000 });
    await expect(other.getByTestId("sync-add-device")).toBeEnabled({ timeout: 10000 });
    await expect(other.getByTestId("sync-message")).toBeVisible();
    await expect(other.getByTestId("sync-devices")).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("back from sign-in restores recovery, pairing and backup controls", async ({ page }) => {
  await open(page);
  await page.getByTestId("sync-email").click();
  await expect(page.getByTestId("sync-email-address")).toBeFocused();
  await page.getByTestId("data-back").click();
  for (const id of ["sync-recovery", "sync-pair-start", "backup-download"])
    await expect(page.getByTestId(id)).toBeEnabled();
  await page.getByTestId("sync-add-device").click();
  await expect(page.getByTestId("sync-qr")).toBeVisible();
  const cancelled = page.waitForResponse(
    (response) => response.url().endsWith("/auth/pairing/cancel") && response.ok(),
  );
  await page.getByTestId("data-back").click();
  await cancelled;
  await expect(page.getByTestId("sync-add-device")).toBeEnabled();
});
