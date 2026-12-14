import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";

/** The dialog switches to confirmation only after validating the selected file. */
export class BackupDialog {
  private readonly root: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.root = page.getByTestId("backup-dialog");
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
    await expect(this.root).toBeHidden();
    await expect(this.root).toHaveJSProperty("open", false);
  }

  /** Confirm the validated file and wait for the app to reload the current route. */
  async restore(contents: string) {
    await this.chooseFile(contents);
    const confirm = this.root.getByTestId("backup-restore");
    await expect(confirm).toBeVisible();
    await Promise.all([this.page.waitForEvent("domcontentloaded"), confirm.click()]);
  }

  async download(kind: "backup" | "damaged") {
    const normal = this.root.getByTestId("backup-download");
    const recovery = this.root.getByTestId("backup-download-damaged");
    const action = kind === "backup" ? normal : recovery;
    await expect(kind === "backup" ? recovery : normal).toBeHidden();
    const [backup] = await Promise.all([this.page.waitForEvent("download"), action.click()]);
    const contents = await readFile(await backup.path(), "utf8");
    await this.root.getByTestId("backup-close").click();
    return contents;
  }
}
