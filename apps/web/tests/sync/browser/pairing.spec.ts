import { expect, test, type Page } from "@playwright/test";
import { decodeFrame } from "../../../src/features/sync/pairing/decoder.ts";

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
      await other.getByTestId("sync-device-name-input").fill("Tablet");
      if (method === "QR") {
        await other.getByTestId("sync-show-qr").click();
        const url = await readQr(other);
        await page.getByTestId("data-close").click();
        await page.goto(url);
        await page.getByTestId("sync-scan-request").click();
        await expect(page).not.toHaveURL(/dolacz/);
      } else {
        await page.getByTestId("sync-pair-start").click();
        await expect(page.getByTestId("sync-scan")).toBeVisible();
        await expect(page.getByTestId("sync-qr")).toHaveCount(0);
        const code = await page.getByTestId("sync-pin").innerText();
        await other.getByTestId("sync-code").fill(code);
        await other.getByTestId("sync-join").click();
      }
      const comparison = await other.getByTestId("sync-comparison").innerText();
      await expect(page.getByTestId("sync-comparison")).toHaveText(comparison, { timeout: 10000 });
      await expect(page.getByTestId("data-dialog")).toContainText("Tablet");
      await expect(other.getByTestId("sync-approve")).toHaveCount(0);
      if (method === "QR")
        await page.route("**/api/auth/devices", (route) => route.abort(), { times: 1 });
      await page.getByTestId("sync-approve").click();
      if (method === "QR") await page.getByTestId("sync-resume").click();
      for (const device of [page, other])
        await expect(device.getByTestId("sync-devices")).toBeVisible({ timeout: 10000 });
      await expect(other.getByTestId("sync-key")).toHaveCount(0);
      await expect(other.getByTestId("sync-pair-start")).toHaveCount(0);
      await page.getByTestId("sync-devices").click();
      await expect(page.getByTestId("sync-device")).toHaveCount(2);
      await other.getByTestId("sync-logout").click();
      await other.getByTestId("sync-logout-confirm").click();
      await expect(other.getByTestId("sync-add-device")).toBeVisible();
      expect(transfers).toEqual([]);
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
    await other.getByTestId("sync-show-qr").click();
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
    await expect(other.getByTestId("sync-message")).toContainText("odrzucono", { timeout: 10000 });
    await expect(other.getByTestId("sync-add-device")).toBeVisible();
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
  await page.getByTestId("sync-show-qr").click();
  await page.getByTestId("sync-cancel").click();
  await expect(page.getByTestId("sync-message")).toContainText("Anulowano");
});
