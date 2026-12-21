import { expect, type Locator } from "@playwright/test";
import { BackupDialog } from "../../backup/browser/backup-dialog.ts";

/** Keyboard actions available from the active compact heading. */
export class ToolMenu {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  private get trigger() {
    return this.root.getByTestId("options-trigger");
  }

  async open() {
    await this.trigger.press("Enter");
    await expect(this.root.getByTestId("options-panel")).toBeVisible();
  }

  async expectClosedWithTriggerFocused() {
    await expect(this.root.getByTestId("options-panel")).toBeHidden();
    await expect(this.trigger).toBeFocused();
  }

  async openBackup() {
    await this.open();
    await this.root.getByTestId("menu-data").press("Enter");
    return new BackupDialog(this.root.page());
  }

  async enterBoard() {
    await this.open();
    await this.root.getByTestId("menu-board").press("Enter");
    await expect(this.root.page().getByTestId("board-exit")).toBeVisible();
  }

  async changeTheme() {
    await this.open();
    await this.root.getByTestId("menu-theme").press("Enter");
  }

  async requestClasses() {
    await this.open();
    await this.root.getByTestId("menu-classes").press("Enter");
  }
}
