import { expect, type Page } from "@playwright/test";
import { ToolMenu } from "../components/tool-menu.ts";
import { Launcher } from "../components/launcher.ts";
import { ActionHint } from "../components/action-hint.ts";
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

  async returnToLauncher() {
    await this.page.getByTestId("home-link").click();
    const launcher = this.page.getByTestId("launcher");
    await expect(launcher).toBeVisible();
    return new Launcher(launcher);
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
    await expect(this.page.getByTestId("workspace-root")).toHaveAttribute("data-theme", theme);
  }

  toolMenu(tool: "cyk" | "gramy") {
    return new ToolMenu(this.page.getByTestId(`page-heading-${tool}`).getByTestId("tool-menu"));
  }

  async exitBoard() {
    await this.page.getByTestId("board-exit").press("Enter");
    await expect(this.page.getByTestId("board-exit")).toBeHidden();
  }

  async expectBackupFocused() {
    await expect(this.page.getByTestId("data-open")).toBeFocused();
  }

  async expectHomeLinkFocused() {
    await expect(this.page.getByTestId("home-link")).toBeFocused();
  }

  async returnFromTimerByKeyboard() {
    await this.page.getByTestId("page-heading-cyk").getByTestId("tool-back").press("Enter");
    await expect(this.page.getByTestId("launcher")).toBeVisible();
  }

  async openTimerForBoard() {
    await this.page.goto("/school/#/cyk");
    return new ActionHint(this.page.getByTestId("page-heading-cyk").getByTestId("board-enter"));
  }

  async openDataByKeyboard() {
    await this.page.getByTestId("data-open").press("Enter");
    const dialog = new BackupDialog(this.page);
    await dialog.expectHomeFocused();
    return dialog;
  }

  private async openBackup() {
    await this.page.getByTestId("data-open").click();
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
