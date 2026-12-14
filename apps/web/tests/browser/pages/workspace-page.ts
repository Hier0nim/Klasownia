import { expect, type Page } from "@playwright/test";
import { BackupDialog } from "../components/backup-dialog.ts";

/** Theme, storage notices and backups belong to the whole workspace. */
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

  async enableDarkTheme() {
    await this.page.getByRole("button", { name: "Włącz ciemny motyw" }).click();
  }

  async expectTheme(theme: "dark" | "light") {
    await expect(this.page.locator("html")).toHaveAttribute("data-theme", theme);
  }

  async expectStorageWarning(message: string) {
    await expect(this.page.locator("#local-label")).toContainText(message);
  }

  async expectStorageWarningCleared(message: string) {
    await expect(this.page.locator("#local-label")).not.toContainText(message);
  }

  private async openBackup() {
    await this.page.getByRole("button", { name: "Kopia zapasowa", exact: true }).click();
    return new BackupDialog(this.page);
  }

  async restoreBackup(contents: string) {
    const dialog = await this.openBackup();
    await dialog.restore(contents);
  }

  /** Return the original file contents so a restore uses the exact export. */
  async downloadBackup() {
    const dialog = await this.openBackup();
    return dialog.download("Pobierz kopię");
  }

  async downloadDamagedDocuments(): Promise<unknown[]> {
    const dialog = await this.openBackup();
    const contents = await dialog.download("Pobierz uszkodzony zapis");
    return JSON.parse(contents).documents;
  }
}
