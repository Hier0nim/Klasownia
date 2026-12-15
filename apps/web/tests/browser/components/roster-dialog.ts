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

  private get keep() {
    return this.root.getByTestId("dialog-keep");
  }

  async expectHeadingFocused() {
    await expect(this.root.getByTestId("dialog-heading")).toBeFocused();
  }

  async expectRosterFocused() {
    await expect(this.students).toBeFocused();
  }

  async expectOpen() {
    await expect(this.root).toBeVisible();
  }

  async dragAcrossBackdrop() {
    const { mouse } = this.root.page();
    await mouse.move(40, 5);
    await mouse.down();
    await mouse.move(180, 5);
    await mouse.move(40, 5);
    await mouse.up();
  }

  async interruptBackdropPress(reason: "cancel" | "different pointer") {
    const press = { clientX: 40, clientY: 5, pointerId: 7, isPrimary: true, button: 0 };
    await this.root.dispatchEvent("pointerdown", press);
    if (reason === "cancel") await this.root.dispatchEvent("pointercancel", press);
    await this.root.dispatchEvent("pointerup", {
      ...press,
      pointerId: reason === "cancel" ? 7 : 8,
    });
    await this.root.dispatchEvent("click", press);
  }

  async clickBackdrop() {
    await this.root.page().mouse.click(40, 5);
  }

  async tapBackdrop() {
    await this.root.page().touchscreen.tap(40, 5);
  }

  async cancelByKeyboard() {
    await this.root.getByTestId("dialog-cancel").press("Enter");
  }

  async requestClose() {
    await this.root.getByTestId("dialog-dismiss").click();
  }

  async escape() {
    await this.root.page().keyboard.press("Escape");
  }

  async expectDismissible() {
    await expect(this.root.getByTestId("dialog-dismiss")).toBeVisible();
    await expect(this.keep).toBeHidden();
  }

  async expectDiscardChoice() {
    await expect(this.keep).toBeFocused();
  }

  async expectDraftIsolated() {
    await this.name.focus();
    await expect(this.keep).toBeFocused();
    await this.root.page().keyboard.press("Tab");
    await expect(this.root.getByTestId("dialog-discard")).toBeFocused();
  }

  async keepEditing() {
    await this.keep.click();
  }

  async expectCloseFocused() {
    await expect(this.root.getByTestId("dialog-dismiss")).toBeFocused();
  }

  async discard() {
    await this.root.getByTestId("dialog-discard").click();
    await this.expectClosed();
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

  async requestReload() {
    await this.reload.click();
    await expect(this.root.getByTestId("dialog-keep-draft")).toBeFocused();
  }

  async cancelReload() {
    await this.requestReload();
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
