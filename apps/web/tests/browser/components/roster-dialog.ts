import { expect, type Locator } from "@playwright/test";
import { AttendanceDialog } from "./attendance-dialog.ts";

/** Source actions for the current Losik or Składy lesson. */
export class RosterChooser {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  private async openByKeyboard() {
    await this.root.page().bringToFront();
    await this.root.getByTestId("roster-summary").press("Enter");
  }

  async requestRefresh() {
    await this.root.getByTestId("roster-refresh").press("Enter");
    return new RosterDialog(this.root.page().getByTestId("workspace-dialog"));
  }

  async expectRefreshFocused() {
    await expect(this.root.getByTestId("roster-refresh")).toBeFocused();
  }

  async openAttendance() {
    await this.root.getByTestId("attendance-open").click();
    return new AttendanceDialog(this.root.page().getByTestId("workspace-dialog"));
  }

  async expectAttendanceFocused() {
    await expect(this.root.getByTestId("attendance-open")).toBeFocused();
  }

  async edit() {
    await this.openByKeyboard();
    const edit = this.root.getByTestId("roster-edit");
    await expect(edit).toBeVisible();
    await edit.press("Enter");
    const dialog = new RosterDialog(this.root.page().getByTestId("workspace-dialog"));
    await dialog.expectOpen();
    return dialog;
  }

  async startNew() {
    await this.openByKeyboard();
    const paste = this.root.getByTestId("roster-paste");
    await expect(paste).toBeVisible();
    await paste.press("Enter");
    return new RosterDialog(this.root.page().getByTestId("workspace-dialog"));
  }

  async expectSummaryFocused() {
    const summary = this.root.getByTestId("roster-summary");
    await expect(summary).toBeVisible();
    await expect(summary).toBeFocused();
  }

  async expectEditFocused() {
    await expect(this.root.getByTestId("roster-edit")).toBeFocused();
  }
}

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

  private get rows() {
    return this.root.getByTestId("roster-row").filter({ visible: true });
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

  private async pupilRow(name: string) {
    const matches: Locator[] = [];
    for (const row of await this.rows.all()) {
      if ((await row.getByTestId("roster-pupil").inputValue()) === name) matches.push(row);
    }
    expect(matches, `Unique pupil named ${name}`).toHaveLength(1);
    const [row] = matches;
    return row;
  }

  async correctPupil(name: string, correction: string) {
    const row = await this.pupilRow(name);
    await row.getByTestId("roster-pupil").fill(correction);
  }

  async removePupil(name: string) {
    const row = await this.pupilRow(name);
    await row.getByTestId("roster-toggle").click();
  }

  async expectPupilRemoved(name: string) {
    const row = await this.pupilRow(name);
    await expect(row.getByTestId("roster-pupil")).toBeDisabled();
  }

  async expectBlankList() {
    await expect(this.students).toHaveValue("");
    await expect(this.root.getByTestId("roster-row")).toHaveCount(0);
    await expect(this.name).toHaveCount(0);
  }

  async expectBlankPupilFocused() {
    await expect(this.rows.getByTestId("roster-pupil")).toBeFocused();
    await expect(this.root.getByTestId("roster-clear")).toHaveCount(0);
  }

  async expectEditingBlocked() {
    await expect(this.root.getByTestId("roster-warning")).toBeVisible();
    await expect(this.submit).toHaveCount(0);
  }

  /** Supply a paste event without using the host clipboard shared by browser workers. */
  async pasteNames(text: string) {
    await this.students.focus();
    const insert = await this.students.evaluate((field, value) => {
      const paste = new ClipboardEvent("paste", {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      });
      // Firefox creates its own DataTransfer instead of reusing the supplied object.
      paste.clipboardData?.setData("text/plain", value);
      return field.dispatchEvent(paste);
    }, text);
    // Synthetic events do not perform the browser's default insertion.
    if (insert) await this.root.page().keyboard.insertText(text);
  }

  async expectAdded(count: number) {
    await expect(this.rows).toHaveCount(count);
    await expect(this.students).toHaveValue("");
    await expect(this.students).toBeFocused();
  }

  async searchPupils(query: string) {
    await this.root.getByTestId("roster-search").fill(query);
  }

  async expectOnlyPupil(name: string, state: "active" | "removed") {
    await expect(this.rows).toHaveCount(1);
    const pupil = this.rows.getByTestId("roster-pupil");
    await expect(pupil).toHaveValue(name);
    if (state === "removed") await expect(pupil).toBeDisabled();
    else await expect(pupil).toBeEnabled();
  }

  async expectFilteredRepeat(repeated: boolean) {
    const hint = this.root.getByTestId("roster-repeat-hint");
    const pupil = this.rows.getByTestId("roster-pupil");
    await expect(this.rows).toHaveAttribute("data-repeat", String(repeated));
    if (repeated) {
      await expect(hint).toBeVisible();
      await expect(pupil).toHaveAttribute("aria-describedby", "roll-repeat");
    } else {
      await expect(hint).toBeHidden();
      await expect(pupil).not.toHaveAttribute("aria-describedby", /roll-repeat/);
    }
  }

  async toggleFilteredPupil() {
    await this.rows.getByTestId("roster-toggle").click();
  }

  async saveChangesByKeyboard(name: string) {
    await this.name.fill(name);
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

  async saveRosterByKeyboard(students: string[]) {
    for (const student of students) {
      await this.students.pressSequentially(student);
      await this.students.press("Enter");
    }
    await this.submit.press("Enter");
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
