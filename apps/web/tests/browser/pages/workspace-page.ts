import { expect, type Page } from "@playwright/test";
import { BackupDialog } from "../components/backup-dialog.ts";

/** Theme and backups belong to the whole workspace. */
export class WorkspacePage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** Open the app, optionally restoring a populated save before the journey. */
  async open(backup?: string) {
    await this.page.goto("/school/");
    if (backup !== undefined) await this.restoreBackup(backup);
  }

  async reload() {
    await this.page.reload();
  }

  async expectNoReloadPrompt() {
    await expect(this.page.getByTestId("save-notice")).toHaveCount(0);
  }

  async enableDarkTheme() {
    await this.page.getByTestId("theme-toggle").click();
  }

  async expectTheme(theme: "dark" | "light") {
    await expect(this.page.locator("html")).toHaveAttribute("data-theme", theme);
  }

  private async openBackup() {
    await this.page.getByTestId("backup-open").click();
    return new BackupDialog(this.page);
  }

  async restoreBackup(contents: string) {
    const dialog = await this.openBackup();
    await dialog.restore(contents);
  }

  /** Return the original file contents so a restore uses the exact export. */
  async downloadBackup() {
    const dialog = await this.openBackup();
    return dialog.download("backup");
  }

  async downloadDamagedDocuments(): Promise<unknown[]> {
    const dialog = await this.openBackup();
    const contents = await dialog.download("damaged");
    return JSON.parse(contents).documents;
  }
}
