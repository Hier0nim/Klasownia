/// <reference lib="es2025.regexp" />
import { expect, type Locator } from "@playwright/test";

/** Keyboard actions in the lesson switcher's list, archive and delete confirmation. */
export class LessonLibrary {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  private row(name: string) {
    const title = this.root
      .page()
      .getByTestId("lesson-name")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.root.getByTestId("lesson-row").filter({ has: title });
  }

  private get input() {
    return this.root.getByTestId("lesson-name-input");
  }

  async expectLessons(names: string[]) {
    const rows = this.root.getByTestId("lesson-row");
    await expect(rows).toHaveCount(names.length);
    await expect(rows.getByTestId("lesson-name")).toHaveText(names);
  }

  async expectCurrent(name: string) {
    await expect(this.row(name).getByTestId("lesson-open")).toHaveAttribute("aria-current", "true");
  }

  async openOptions(name: string) {
    await this.row(name).getByTestId("options-trigger").press("Enter");
  }

  async expectRenameFocused(name: string) {
    await expect(this.row(name).getByTestId("lesson-rename")).toBeFocused();
  }

  async startFocusedRename() {
    await this.root.page().keyboard.press("Enter");
  }

  async expectNameFocused() {
    await expect(this.input).toBeFocused();
  }

  async cancelRename(draft: string) {
    await this.input.fill(draft);
    await this.root.getByTestId("dialog-cancel").press("Enter");
  }

  async expectOptionsFocused(name: string) {
    await expect(this.row(name).getByTestId("options-trigger")).toBeFocused();
  }

  async archive(name: string) {
    await this.openOptions(name);
    await this.row(name).getByTestId("lesson-archive").press("Enter");
  }

  async expectLessonFocused(name: string) {
    await expect(this.row(name).getByTestId("lesson-open")).toBeFocused();
  }

  async requestArchivedDeletion(name: string) {
    await this.root.getByTestId("lesson-tab-archive").press("Enter");
    await this.row(name).getByTestId("lesson-open").press("Enter");
    await this.root.getByTestId("lesson-delete").press("Enter");
  }

  async expectCancelFocused() {
    await expect(this.root.getByTestId("lesson-cancel-delete")).toBeFocused();
  }

  async tabToConfirm() {
    await this.root.page().keyboard.press("Tab");
  }

  async expectConfirmFocused() {
    await expect(this.root.getByTestId("lesson-confirm-delete")).toBeFocused();
  }

  async confirmDeletion() {
    await this.root.page().keyboard.press("Enter");
  }

  async deleteFocusedLesson() {
    await this.root.page().keyboard.press("Enter");
    await this.root.getByTestId("lesson-delete").press("Enter");
    await this.root.getByTestId("lesson-confirm-delete").press("Enter");
  }

  async expectEmptyArchiveFocused() {
    await expect(this.root.getByTestId("lesson-row")).toHaveCount(0);
    await expect(this.root.getByTestId("dialog-heading")).toBeFocused();
  }
}
