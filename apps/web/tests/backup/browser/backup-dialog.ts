import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";

/** The dialog switches to confirmation only after validating the selected file. */
export class BackupDialog {
  private readonly root: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.root = page.getByTestId("data-dialog");
  }

  async expectHomeFocused() {
    await expect(this.root).toHaveJSProperty("open", true);
    await expect(this.root.getByTestId("data-heading")).toBeFocused();
    await expect(this.root.getByTestId("data-back")).toHaveCount(0);
    await expect(this.root.getByTestId("backup-restore")).toHaveCount(0);
  }

  async expectPairingAvailable() {
    await expect(this.root.getByTestId("sync-pair-start")).toBeEnabled();
    await expect(this.root.getByTestId("sync-add-device")).toBeEnabled();
  }

  async startPairing() {
    await this.root.getByTestId("sync-pair-start").click();
  }

  async expectReloadRequired() {
    await this.expectNoSyncActions();
    await expect(this.root.getByTestId("backup-download")).toBeDisabled();
    await expect(this.root.getByTestId("backup-choose-file")).toBeDisabled();
  }

  async expectNoSyncActions() {
    await expect(this.root.getByTestId("sync-pair-start")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-add-device")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-email")).toHaveCount(0);
    await expect(this.root.getByTestId("sync-resume")).toHaveCount(0);
  }

  async expectDraftProtected() {
    await this.expectHomeFocused();
    await this.expectNoSyncActions();
    await expect(this.root.getByTestId("backup-download")).toBeEnabled();
    await expect(this.root.getByTestId("backup-choose-file")).toBeDisabled();
  }

  async reviewRestore(contents: string) {
    await this.chooseFile(contents);
    await expect(this.root.getByTestId("backup-restore")).toBeVisible();
    await expect(this.root.getByTestId("data-heading")).toBeFocused();
    await expect(this.root.getByTestId("backup-choose-file")).toHaveCount(0);
  }

  async backByKeyboard() {
    await this.root.getByTestId("data-back").press("Enter");
    await this.expectHomeFocused();
  }

  async chooseFile(contents: string) {
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser"),
      this.root.getByTestId("backup-choose-file").click(),
    ]);
    await chooser.setFiles({
      name: "kopia.json",
      mimeType: "application/json",
      buffer: Buffer.from(contents),
    });
  }

  async expectFileRejected() {
    const status = this.root.getByTestId("backup-status");
    await expect(status).toBeVisible();
    await expect(status).not.toBeEmpty();
    await expect(this.root.getByTestId("backup-restore")).toHaveCount(0);
    await expect(this.root.getByTestId("backup-choose-file")).toBeEnabled();
  }

  async closeByEscape() {
    await this.page.keyboard.press("Escape");
    await this.expectClosed();
  }

  private async expectClosed() {
    // The close event restores focus after the native dialog becomes hidden.
    await expect(this.root.getByTestId("data-close")).toHaveCount(0);
    await expect(this.root).toHaveJSProperty("open", false);
  }

  /** Confirm the validated file and wait until the workspace is interactive again. */
  async restore(contents: string) {
    await this.chooseFile(contents);
    const confirm = this.root.getByTestId("backup-restore");
    await expect(confirm).toBeVisible();
    await confirm.click();
    await this.expectClosed();
  }

  async download() {
    const action = this.root.getByTestId("backup-download");
    const [backup] = await Promise.all([this.page.waitForEvent("download"), action.click()]);
    const contents = await readFile(await backup.path(), "utf8");
    await this.root.getByTestId("data-close").click();
    await this.expectClosed();
    return contents;
  }
}
