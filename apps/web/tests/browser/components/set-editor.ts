import { expect, type Locator } from "@playwright/test";
import { ToolMenu } from "./tool-menu.ts";
import { SetConfirmation } from "./set-confirmation.ts";

/** Task numbers follow the teacher's list, starting at one. */
export class SetEditor {
  private readonly root: Locator;
  private readonly name: Locator;
  private readonly save: Locator;
  private readonly reload: Locator;
  private readonly back: Locator;
  private readonly tasks: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.name = root.getByTestId("set-name-input");
    this.save = root.getByTestId("set-save");
    this.reload = root.getByTestId(/^set-reload(?:-conflict)?$/);
    this.back = root.getByTestId("set-editor-back");
    this.tasks = root.getByTestId("set-task");
  }

  private url(task: number) {
    return this.tasks.nth(task - 1).getByTestId("set-task-url");
  }

  private async confirmation(action: "confirm" | "discard") {
    const dialog = new SetConfirmation(this.root.page(), action);
    await dialog.expectOpen();
    return dialog;
  }

  async draftName(name: string) {
    await this.name.fill(name);
  }

  async expectName(name: string) {
    await expect(this.name).toHaveValue(name);
  }

  async addTask() {
    await this.root.getByTestId("set-task-add").click();
  }

  async draftUrl(task: number, url: string) {
    await this.url(task).fill(url);
  }

  async expectUrlFocused(task: number) {
    await expect(this.url(task)).toBeFocused();
  }

  async expectUrl(task: number, url: string) {
    await expect(this.url(task)).toHaveValue(url);
  }

  async expectInvalidUrl(task: number) {
    await this.expectUrlFocused(task);
    await expect(this.url(task)).toHaveAttribute("aria-invalid", "true");
    await expect(this.tasks.nth(task - 1).getByTestId("set-task-error")).toBeVisible();
  }

  async removeLastTaskAndUndo() {
    const count = await this.tasks.count();
    await this.tasks.last().getByTestId("set-task-remove").click();
    await expect(this.tasks).toHaveCount(count - 1);
    const toast = this.root.page().getByTestId("set-notification");
    await toast.getByTestId("set-task-undo").click();
    await expect(this.tasks).toHaveCount(count);
  }

  async submitDraft() {
    await this.root.page().bringToFront();
    await this.save.click();
  }

  async saveTaskChanges() {
    await this.submitDraft();
    const dialog = await this.confirmation("confirm");
    await dialog.confirm();
  }

  async saveTaskChangesByKeyboard(task: number) {
    await this.url(task).press("ControlOrMeta+s");
    const dialog = await this.confirmation("confirm");
    await dialog.confirm();
  }

  async expectConflict() {
    await expect(this.root.getByTestId("form-message")).toBeVisible();
    await expect(this.save).toBeDisabled();
    await expect(this.reload).toHaveCount(1);
    await expect(this.root.getByTestId("set-reload-conflict")).toBeVisible();
  }

  async trySavingNameByKeyboard() {
    await this.name.press("ControlOrMeta+s");
  }

  async cancelReload() {
    await this.reload.click();
    const dialog = await this.confirmation("discard");
    await dialog.cancelByClick();
    await expect(this.reload).toBeFocused();
  }

  async discardAndReload() {
    await this.reload.click();
    const dialog = await this.confirmation("discard");
    await dialog.confirm();
    await expect(this.save).toBeEnabled();
    await expect(this.reload).toBeHidden();
  }

  async returnToBoard() {
    await this.back.click();
    await expect(this.root).toBeHidden();
  }

  async cancelLeaving() {
    await this.back.click();
    const dialog = await this.confirmation("discard");
    await dialog.cancelByClick();
    await expect(this.back).toBeFocused();
  }

  async requestHistoryBack() {
    // The app handles the history event before the teacher approves navigation.
    await this.root.page().evaluate(() => history.back());
    return this.confirmation("discard");
  }

  get menu() {
    return new ToolMenu(this.root.getByTestId("tool-menu"));
  }

  async requestClassesFromMenu() {
    await this.menu.requestClasses();
    return this.confirmation("discard");
  }

  async requestClasses() {
    await this.root.page().getByTestId("classes-link").click();
    return this.confirmation("discard");
  }

  async expectClassesLinkFocused() {
    await expect(this.root.page().getByTestId("classes-link")).toBeFocused();
  }

  async requestDeletion() {
    await this.root.getByTestId("set-delete").click();
    return this.confirmation("discard");
  }

  async expectDeleteFocused() {
    await expect(this.root.getByTestId("set-delete")).toBeFocused();
  }
}
