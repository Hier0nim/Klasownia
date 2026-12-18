import { readFile } from "node:fs/promises";
import type { Download } from "@playwright/test";
import { expect, type Page } from "@playwright/test";
export class SyncDialog {
  private readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  private get root() {
    return this.page.getByTestId("data-dialog");
  }
  private async open() {
    await this.page.bringToFront();
    await this.page.getByTestId("data-open").click();
  }
  async limitedPairing() {
    await this.open();
    const start = this.root.getByTestId("sync-pair-start");
    await start.press("Enter");
    await expect(start).toBeDisabled();
    await expect(this.root.getByTestId("sync-pair-start-cooldown")).toContainText("0:04");
    await this.root.getByTestId("data-close").click();
    await this.open();
    await expect(start).toBeDisabled();
    await expect(this.root.getByTestId("sync-email")).toBeEnabled();
    await this.root.getByTestId("data-close").click();
  }
  async expectPinTime(time: string) {
    await expect(this.root.getByTestId("sync-pin-time")).toContainText(time);
  }
  async limitedEmail(address: string) {
    await this.open();
    await this.root.getByTestId("sync-email").press("Enter");
    const button = this.root.getByTestId("sync-email-request");
    await this.root.getByTestId("sync-email-address").fill(address);
    await button.press("Enter");
    await expect(this.root.getByTestId("sync-cooldown")).toContainText("0:03");
    await expect(this.root.getByTestId("sync-email-address")).toHaveValue(address);
    await expect(button).toBeDisabled();
    await this.root.getByTestId("data-back").press("Enter");
    await this.root.getByTestId("sync-email").press("Enter");
    await expect(button).toBeDisabled();
    await this.root.getByTestId("sync-email-address").fill(address);
  }
  private async replaceAddress(address: string) {
    const field = this.root.getByTestId("sync-email-address");
    await field.press("ControlOrMeta+a");
    await field.press("Backspace");
    await expect(field).toHaveValue("");
    await field.pressSequentially(address);
    await expect(field).toHaveValue(address);
  }
  async changeLimitedAddress(sameAddress: string, differentAddress: string) {
    const button = this.root.getByTestId("sync-email-request");
    const field = this.root.getByTestId("sync-email-address");
    await expect(button).toBeEnabled();
    await button.press("Enter");
    await expect(this.root.getByTestId("sync-cooldown")).toContainText("0:17");
    await expect(field).toBeFocused();
    await this.root.getByTestId("data-close").click();
    await this.open();
    await this.root.getByTestId("sync-email").press("Enter");
    await field.fill(sameAddress);
    await expect(field).toHaveValue(sameAddress);
    await expect(button).toBeDisabled();
    await this.replaceAddress(differentAddress);
    await expect(button).toBeEnabled();
    await expect(this.root.getByTestId("sync-cooldown")).toHaveCount(0);
  }
  async requestEmailCode() {
    const button = this.root.getByTestId("sync-email-request");
    await expect(button).toBeEnabled();
    await button.press("Enter");
    await expect(this.root.getByTestId("sync-otp")).toBeFocused();
  }
  async expectOtpTime(time: string) {
    await expect(this.root.getByTestId("sync-otp-time")).toContainText(time);
    await expect(this.root.getByTestId("sync-otp")).toBeFocused();
  }
  async expectOtpExpired() {
    await expect(this.root.getByTestId("sync-email-verify")).toBeDisabled();
    await expect(this.root.getByTestId("sync-email-again")).toBeEnabled();
  }
  async reissue(expected: string) {
    await this.root.getByTestId("sync-reissue").press("Enter");
    await expect(this.root.getByTestId("sync-pin")).toHaveText(expected);
    await expect(this.root.getByTestId("sync-qr")).toBeVisible();
  }
  async cancelComparison() {
    await this.root.getByTestId("sync-cancel").press("Enter");
    await this.expectPairingEnded();
  }
  async resumeConflictingSession() {
    await this.root.getByTestId("sync-join").press("Enter");
    await expect(this.root.getByTestId("sync-logout")).toBeEnabled();
    await this.root.getByTestId("sync-resume").press("Enter");
    await expect(this.root.getByTestId("sync-upload")).toBeEnabled();
  }
  async expectNewChallengeRequired(code: string) {
    await this.root.getByTestId("sync-otp").fill(code);
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(this.root.getByTestId("sync-otp")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-otp-time")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-email-request")).toBeEnabled();
  }
  async backFromPin() {
    await this.root.getByTestId("data-back").press("Enter");
    await expect(this.root.getByTestId("data-heading")).toBeFocused();
    await expect(this.root.getByTestId("sync-pin")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-qr")).toHaveCount(0);
    await expect(this.root.getByTestId("backup-download")).toBeVisible();
    await expect(this.root.getByTestId("sync-resume")).toHaveCount(0);
  }

  async enterCodeAndDismiss(code: string) {
    await this.root.getByTestId("sync-add-device").press("Enter");
    const input = this.root.getByTestId("sync-code");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.fill(code);
    await input.press("Escape");
    await expect(this.root).toBeHidden();
    await expect(this.page.getByTestId("data-open")).toBeFocused();
    await this.open();
    await expect(this.root.getByTestId("sync-pin")).toHaveCount(0);
    await this.root.getByTestId("sync-add-device").press("Enter");
    await expect(input).toHaveValue("");
    await this.root.getByTestId("data-close").press("Enter");
    await expect(this.page.getByTestId("data-open")).toBeFocused();
  }

  async cancelAndResume() {
    await this.root.getByTestId("data-close").click();
    await expect(this.page.getByTestId("data-open")).toBeFocused();
    await this.open();
    await this.root.getByTestId("sync-resume").click();
  }
  async downloadKey() {
    await this.open();
    await this.root.getByTestId("sync-key").click();
    const [download] = await Promise.all([
      this.page.waitForEvent("download"),
      this.root.getByTestId("sync-key-download").click(),
    ]);
    await this.root.getByTestId("data-close").click();
    return download;
  }
  async recover(download: Download, name = download.suggestedFilename()) {
    await this.open();
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser"),
      this.root.getByTestId("sync-recovery").click(),
    ]);
    const extensions = await chooser.element().getAttribute("accept");
    expect(extensions?.split(",")).toEqual(expect.arrayContaining([".key", ".klucz"]));
    await chooser.setFiles({
      name,
      mimeType: "application/octet-stream",
      buffer: await readFile(await download.path()),
    });
  }
  async expectRefusal() {
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(this.root.getByTestId("sync-switch")).toHaveCount(0);
  }
  async renameDevice(current: boolean, before: string, after: string) {
    await this.open();
    await this.root.getByTestId("sync-devices").click();
    await expect(this.root.getByTestId("sync-pair-start")).toBeVisible();
    const row = this.root
      .getByTestId("sync-device")
      .filter(
        current
          ? { has: this.page.getByTestId("sync-current") }
          : { hasNot: this.page.getByTestId("sync-current") },
      );
    await expect(row.getByTestId("sync-device-name")).toHaveText(before);
    await row.getByTestId("sync-rename").press("Enter");
    const field = row.getByTestId("sync-rename-input");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(before);
    await field.fill(after);
    await row.getByTestId("sync-rename-save").press("Enter");
    await expect(row.getByTestId("sync-rename")).toBeFocused();
    if (after.trim()) await expect(row.getByTestId("sync-device-name")).toHaveText(after.trim());
    else await expect(row.getByTestId("sync-device-name")).not.toHaveText(before);
    await this.root.getByTestId("data-close").click();
  }
  async revokeOther() {
    await this.open();
    await this.root.getByTestId("sync-devices").click();
    const devices = this.root.getByTestId("sync-device");
    await expect(devices).toHaveCount(2);
    await devices.getByTestId("sync-revoke").press("Enter");
    await devices.getByTestId("sync-device-cancel").press("Enter");
    await expect(devices.getByTestId("sync-revoke")).toBeFocused();
    await devices.getByTestId("sync-revoke").click();
    await devices.getByTestId("sync-revoke-confirm").click();
    await expect(devices).toHaveCount(1);
    await this.root.getByTestId("data-close").click();
  }
  async cancelAndLogout() {
    await this.page.bringToFront();
    await expect(this.root.getByTestId("sync-switch")).toBeEnabled({ timeout: 15000 });
    await this.page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await this.page.context().setOffline(true);
    await this.root.getByTestId("data-close").click();
    await this.page.reload();
    await this.open();
    await this.root.getByTestId("sync-logout").click();
    await Promise.all([
      this.page.waitForEvent("domcontentloaded"),
      this.root.getByTestId("sync-logout-confirm").click(),
    ]);
    await this.expectLocal();
  }
  async refresh() {
    await this.open();
    await Promise.all([
      this.page.waitForEvent("domcontentloaded"),
      this.root.getByTestId("sync-refresh").click(),
    ]);
    await this.expectStatus("rejected");
  }
  async rejectedAtLogout() {
    await this.open();
    await this.root.getByTestId("sync-logout").click();
    await expect(this.root.getByTestId("sync-export")).toHaveCount(0);
    const [download] = await Promise.all([
      this.page.waitForEvent("download"),
      this.root.getByTestId("sync-recovery-export").click(),
    ]);
    const result = await readFile(await download.path(), "utf8");
    await this.root.getByTestId("data-close").click();
    return JSON.parse(result).workspace;
  }
  async expectLogoutBlocked() {
    await this.open();
    await this.root.getByTestId("sync-logout").click();
    await this.root.getByTestId("sync-logout-confirm").click();
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await this.root.getByTestId("data-close").click();
  }
  async signOutWithPending() {
    await this.open();
    await this.root.getByTestId("sync-logout").click();
    await expect(this.root.getByTestId("sync-export")).toBeVisible();
    await this.root.getByTestId("data-back").click();
    await this.root.getByTestId("sync-logout").click();
    // Interrupt the fence write after the enrolled database has been cleared.
    await this.page.evaluate(() => {
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "klasownia-logout") throw new Error("Interrupted");
        save.call(this, key, value);
      };
    });
    await this.root.getByTestId("sync-logout-confirm").click();
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await this.page.reload();
    await this.expectLocal();
  }
  async discardAfterRevocation() {
    await this.page.bringToFront();
    const notice = this.page.getByTestId("stale-dialog");
    await expect(notice).toBeVisible({ timeout: 20000 });
    await expect(this.page.getByTestId("workspace-main")).toBeHidden();
    await this.page.keyboard.press("Escape");
    await expect(notice).toBeVisible();
    await Promise.all([
      this.page.waitForEvent("domcontentloaded"),
      notice.getByTestId("stale-reload").click(),
    ]);
    await this.expectLocal();
  }
  async expectLocal() {
    await expect(this.page.getByTestId("sync-status")).toHaveCount(0);
    await expect(this.page.getByTestId("data-open")).toBeVisible();
  }
  async requestPairing() {
    await this.page.getByTestId("data-open").click();
    await this.root.getByTestId("sync-pair-start").click();
    const code = await this.root.getByTestId("sync-pin").innerText();
    await expect(this.root.getByTestId("sync-qr")).toBeVisible();
    expect((await this.root.getByTestId("sync-pin").innerText()) === code).toBe(true);
    return code;
  }
  async join(code: string, name?: string, delayed = false) {
    await this.page.bringToFront();
    await this.page.getByTestId("data-open").press("Enter");
    await this.root.getByTestId("sync-add-device").click();
    await this.root.getByTestId("sync-code").fill(code);
    if (name) await this.root.getByTestId("sync-device-name-input").fill(name);
    const release =
      delayed &&
      (await this.page.evaluateHandle(() => {
        let resume!: () => void;
        const delay = new Promise<void>((resolve) => {
          resume = resolve;
        });
        const original = window.fetch;
        window.fetch = async (input, init) => {
          const response = await original(input, init);
          if (typeof input === "string" && input.endsWith("/api/auth/pairing/join")) await delay;
          return response;
        };
        return resume;
      }));
    await this.root.getByTestId("sync-join").click();
    if (release) {
      const field = this.root.getByTestId("sync-code");
      await expect(field).toBeDisabled();
      await field.evaluate((input) => {
        (input as HTMLInputElement).value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await release.evaluate((resume) => resume());
    }
    return this.comparison();
  }
  async comparison() {
    await this.page.bringToFront();
    const value = this.root.getByTestId("sync-comparison");
    await expect(value).toBeVisible({ timeout: 15000 });
    return value.innerText();
  }
  async reject() {
    await expect(this.root.getByTestId("sync-reject")).toBeEnabled();
    await this.root.getByTestId("sync-reject").press("Enter");
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(this.root.getByTestId("sync-approve")).toHaveCount(0);
  }
  async openInvitation(id: string) {
    await this.page.goto(`/school/#/dolacz/${id}`);
    await expect(this.root.getByTestId("sync-join")).toBeEnabled();
    await expect(this.root.getByTestId("sync-code")).toHaveCount(0);
    await expect(this.page).toHaveURL(/\/school\/#\/$/);
  }
  async joinInvitation(name: string) {
    await this.root.getByTestId("sync-device-name-input").fill(name);
    await this.root.getByTestId("sync-join").press("Enter");
    return this.comparison();
  }
  async expectPairingEnded() {
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(this.root.getByTestId("sync-comparison")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-pin")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-add-device")).toBeEnabled();
  }
  async expectSessionEnded() {
    await this.expectPairingEnded();
    await expect(this.root.getByTestId("sync-resume")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-logout")).toHaveCount(0);
  }
  async resend() {
    await this.root.getByTestId("sync-email-again").press("Enter");
    await expect(this.root.getByTestId("sync-otp")).toBeEditable();
  }
  async changeAddress(address: string, name: string) {
    await this.root.getByTestId("sync-email-change").press("Enter");
    const field = this.root.getByTestId("sync-email-address");
    await expect(field).toBeFocused();
    await this.replaceAddress(address);
    await this.root.getByTestId("sync-device-name-input").fill(name);
    await this.requestEmailCode();
  }
  async pasteOtp(value: string) {
    const field = this.root.getByTestId("sync-otp");
    await field.evaluate((input, code) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", code);
      const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
      // Firefox drops the clipboard payload of synthetic paste events.
      if (event.clipboardData?.getData("text") !== code)
        Object.defineProperty(event, "clipboardData", { value: clipboardData });
      input.dispatchEvent(event);
    }, value);
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  }
  async resumeLostApproval() {
    await this.page.bringToFront();
    await expect(this.root.getByTestId("sync-approve")).toBeEnabled({ timeout: 15000 });
    await this.root.getByTestId("sync-approve").press("Enter");
    await expect(this.root.getByTestId("sync-upload")).toBeEnabled();
    await this.page.reload();
    await this.open();
    await this.root.getByTestId("sync-logout").click();
    await expect(this.root.getByTestId("sync-logout-confirm")).toBeEnabled();
    await this.root.getByTestId("data-close").click();
    await this.open();
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser"),
      this.root.getByTestId("sync-recovery").click(),
    ]);
    await chooser.setFiles({
      name: "klasownia.klucz",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("KLASOWNIA-1:" + "0".repeat(64)),
    });
    await this.expectRefusal();
    await this.root.getByTestId("sync-resume").click();
    await expect(this.root.getByTestId("sync-upload")).toBeEnabled();
  }
  async approve() {
    await this.page.bringToFront();
    await expect(this.root.getByTestId("sync-approve")).toBeEnabled({ timeout: 15000 });
    await expect(this.root.getByTestId("data-heading")).toBeFocused();
    await this.root.getByTestId("sync-approve").press("Enter");
    await expect(this.root.getByTestId("sync-upload")).toBeEnabled();
  }
  async expectWaiting() {
    await this.page.bringToFront();
    await expect(this.root.getByTestId("sync-waiting")).toHaveAttribute("aria-busy", "false", {
      timeout: 15000,
    });
    await expect(this.root.getByTestId("sync-upload")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-empty")).toHaveCount(0);
  }
  async expectUploadNotCompleted() {
    await this.page.bringToFront();
    await this.root.getByTestId("sync-upload").click();
    await expect(this.root.getByTestId("sync-message")).toBeVisible();
    await expect(this.root.getByTestId("sync-upload")).toBeEnabled();
  }
  async enter(mode: "upload" | "switch" | "empty") {
    await this.root.getByTestId(`sync-${mode}`).click();
    await this.expectStatus("confirmed");
  }
  async expectStatus(status: "offline" | "confirmed" | "rejected" | "attention") {
    await this.page.bringToFront();
    await expect(this.page.getByTestId("sync-status")).toHaveAttribute("data-state", status, {
      timeout: 24000,
    });
  }
}
