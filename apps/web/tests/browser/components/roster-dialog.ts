import { expect, type Locator } from "@playwright/test";

/** Class editors and one-off rosters share the same save and conflict controls. */
export class RosterDialog {
  private readonly root: Locator;
  private readonly submit: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.submit = root.getByTestId("dialog-submit");
  }

  private get name() {
    return this.root.getByTestId("class-name-input");
  }

  private get students() {
    return this.root.getByTestId("roster-names");
  }

  private get reload() {
    return this.root.getByTestId("dialog-reload");
  }

  async saveClass(name: string, students: string[]) {
    await this.name.fill(name);
    await this.students.fill(students.join("\n"));
    await this.submit.click();
    await expect(this.root).not.toBeVisible();
  }

  async expectNameFocused() {
    await expect(this.name).toBeFocused();
  }

  async saveChangesByKeyboard(name: string, students: string[]) {
    await this.name.fill(name);
    await this.students.fill(students.join("\n"));
    await this.submit.press("Enter");
  }

  async draftName(name: string) {
    await this.name.fill(name);
  }

  async saveName(name: string) {
    await this.draftName(name);
    await this.submit.click();
  }

  async draftRoster(students: string[]) {
    await this.students.fill(students.join("\n"));
  }

  async submitDraft() {
    await this.root.page().bringToFront();
    await this.submit.click();
  }

  async expectSaveConflict() {
    const actions = this.root.getByTestId("dialog-actions");
    await expect(actions.getByTestId("form-message")).toBeVisible();
    await expect(this.reload).toBeEnabled();
    await expect(this.submit).toBeDisabled();
  }

  async expectName(name: string) {
    await expect(this.name).toHaveValue(name);
  }

  async expectRoster(students: string[]) {
    await expect(this.students).toHaveValue(students.join("\n"));
  }

  async cancelReload() {
    await this.reload.click();
    await this.root.getByTestId("dialog-keep-draft").click();
  }

  async expectReloadFocused() {
    await expect(this.reload).toBeFocused();
  }

  async discardAndReload() {
    await this.reload.click();
    await this.root.getByTestId("dialog-discard-draft").click();
  }

  async expectSaveEnabled() {
    await expect(this.submit).toBeEnabled();
  }

  async expectClosed() {
    await expect(this.root).toBeHidden();
    await expect(this.root).toHaveJSProperty("open", false);
  }
}
