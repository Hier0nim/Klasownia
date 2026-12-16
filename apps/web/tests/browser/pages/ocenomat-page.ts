import { expect, type Locator, type Page } from "@playwright/test";
import { LockerReveal } from "../components/locker-reveal.ts";
import { LockerTurnSettings } from "../components/locker-turn-settings.ts";
import { LockerTurns } from "../components/locker-turns.ts";
import { SetLibrary } from "../components/set-library.ts";
import { SetConfirmation } from "../components/set-confirmation.ts";
import { ToolMenu } from "../components/tool-menu.ts";
import { SetEditor } from "../components/set-editor.ts";

export class OcenomatPage {
  private readonly page: Page;
  private readonly board: Locator;
  private readonly options: Locator;
  private readonly switcher: Locator;
  private readonly doors: Locator;
  readonly turns: LockerTurns;

  constructor(page: Page) {
    this.page = page;
    this.board = page.getByTestId("locker-board");
    this.options = this.board.getByTestId("options-menu").filter({ visible: true });
    this.switcher = this.board.getByTestId("lesson-switch-ocenomat");
    this.turns = new LockerTurns(this.board.getByTestId("locker-turns"));
    this.doors = this.board.getByTestId("locker-door");
  }

  async open() {
    await this.page.goto("/school/#/ocenomat");
    await expect(this.board).toBeVisible();
  }

  async reload() {
    await this.page.reload();
  }

  async returnByHistoryForward() {
    await this.page.evaluate(() => history.forward());
    await this.expectRoute();
    await expect(this.board).toBeVisible();
  }

  async expectRoute() {
    await expect(this.page).toHaveURL(/#\/ocenomat$/);
  }

  async expectClassesRoute() {
    await expect(this.page).toHaveURL(/#\/klasy$/);
    await expect(this.page.getByTestId("workspace-main")).toBeFocused();
  }

  async expectDoors({ opened, closed }: { opened: number; closed: number }) {
    const doors = this.doors.filter({ visible: true });
    const check = this.page.getByTestId("locker-opened");
    await expect(doors.filter({ has: check.filter({ visible: true }) })).toHaveCount(opened);
    await expect(doors.filter({ hasNot: check })).toHaveCount(closed);
    const progress = this.board.getByTestId("locker-progress");
    await expect(progress).toBeVisible();
    await expect(progress).toHaveText(new RegExp(`^\\D*${closed}\\D+${opened + closed}\\D*$`));
  }

  /** Door numbers start at one and stay fixed when a task is revealed. */
  private door(number: number) {
    return this.doors.nth(number - 1);
  }

  async focusClosedDoor(number: number) {
    const door = this.door(number);
    await expect(door.getByTestId("locker-opened")).toHaveCount(0);
    await door.focus();
  }

  async expectOpenedDoorFocused(number: number) {
    await this.page.bringToFront();
    const door = this.door(number);
    await expect(door.getByTestId("locker-opened")).toBeVisible();
    await expect(door).toBeFocused();
  }

  async revealDoor(number: number, input: "keyboard" | "mouse" | "touch" = "mouse") {
    const door = this.door(number);
    if (input === "keyboard") await door.press("Enter");
    else if (input === "touch") await door.tap();
    else await door.click();
    const reveal = new LockerReveal(this.page.getByTestId("locker-reveal"));
    await reveal.expectOpen();
    return reveal;
  }

  async showBoardOnPhone() {
    await new ToolMenu(this.board.getByTestId("tool-menu")).enterBoard();
    await expect(this.board.getByTestId("locker-configure-turns")).toBeHidden();
    await expect(this.switcher).toBeHidden();
  }

  async requestNextRound() {
    await this.board.getByTestId("locker-next-round").press("Enter");
    const dialog = new SetConfirmation(this.page, "confirm");
    await dialog.expectOpen();
    return dialog;
  }

  async expectNextRoundFocused() {
    await expect(this.board.getByTestId("locker-next-round")).toBeFocused();
  }

  async expectNoNextRound() {
    await expect(this.board.getByTestId("locker-next-round")).toBeHidden();
  }

  async requestRoundByKeyboard() {
    await this.options.getByTestId("options-trigger").press("Enter");
    await this.options.getByTestId("locker-new-round").press("Enter");
    const dialog = new SetConfirmation(this.page, "confirm");
    await dialog.expectOpen();
    return dialog;
  }

  async startNewRound() {
    await this.options.getByTestId("options-trigger").click();
    await this.options.getByTestId("locker-new-round").click();
    await new SetConfirmation(this.page, "confirm").confirm();
  }

  async expectOptionsFocused() {
    await expect(this.options.getByTestId("options-trigger")).toBeFocused();
  }

  async expectBoardTitleFocused() {
    await this.page.bringToFront();
    await expect(this.board.getByTestId("tool-title")).toBeFocused();
  }

  async expectNoReloadPrompt() {
    await expect(this.page.getByTestId("save-notice")).toHaveCount(0);
  }

  async expectSelectedSet(name: string) {
    const title = this.switcher.getByTestId("lesson-name");
    await expect(title).toBeVisible();
    await expect(title).toHaveText(name);
  }

  async browseSets(input: "mouse" | "keyboard" | "touch" = "mouse") {
    if (input === "touch") await this.switcher.tap();
    else if (input === "keyboard") await this.switcher.press("Enter");
    else await this.switcher.click();
    const picker = this.page.getByTestId("set-picker");
    await expect(picker).toBeVisible();
    return new SetLibrary(picker);
  }

  /** Activate the switcher on focus return, before the queued dialog close event. */
  async reopenSetsFromBackdrop() {
    await this.switcher.evaluate((button) => {
      if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a set switcher button");
      button.addEventListener("focus", () => queueMicrotask(() => button.click()), { once: true });
    });
    await this.page.mouse.click(10, 10);
    await expect(this.page.getByTestId("set-picker").getByTestId("dialog-heading")).toBeFocused();
  }

  async expectSwitcherFocused() {
    await expect(this.switcher).toBeFocused();
  }

  async openLibrary() {
    await this.page.goto("/school/#/ocenomat");
    const library = this.page.getByTestId("set-library");
    await expect(library).toBeVisible();
    return new SetLibrary(library);
  }

  async selectSet(name: string) {
    const picker = await this.browseSets();
    await picker.open(name);
  }

  async expectEditableSet(name: string) {
    const picker = await this.browseSets();
    await picker.expectEditable(name);
  }

  private async editor() {
    const root = this.page.getByTestId("set-editor");
    await expect(root).toBeVisible();
    return new SetEditor(root);
  }

  async createFirstSet() {
    await this.page.getByTestId("set-library").getByTestId("set-create-first").click();
    return this.editor();
  }

  async editSavedSet(name: string) {
    const picker = await this.browseSets();
    return picker.edit(name);
  }

  async editCurrentSet() {
    await expect(this.options).toHaveCount(1);
    await this.options.getByTestId("options-trigger").click();
    await this.options.getByTestId("locker-edit-set").click();
    return this.editor();
  }

  async expectDeletionNotice() {
    await expect(this.page.getByTestId("set-notification")).toBeVisible();
  }

  async expectEmptyLibrary() {
    const library = this.page.getByTestId("set-library");
    await expect(library.getByTestId("set-library-empty")).toBeVisible();
    await expect(library.getByTestId("set-create-first")).toBeEnabled();
    await expect(library.getByTestId("set-row")).toHaveCount(0);
    await expect(library.getByTestId("set-search")).toBeHidden();
    await expect(this.board).toBeHidden();
    await expect(this.board.getByTestId("locker-queue")).toHaveCount(0);
  }

  async expectAttendance(present: number, total: number) {
    const count = this.board.getByTestId("locker-attendance-count");
    await expect(count).toBeVisible();
    await expect(count).toHaveText(new RegExp(`^\\D*${present}\\D+${total}\\D*$`));
  }

  async openTurnSettings() {
    await this.board.getByTestId("locker-configure-turns").click();
    return new LockerTurnSettings(this.page.getByTestId("workspace-dialog"));
  }

  async drawPerson() {
    const turns = this.board.getByTestId("locker-turns");
    await turns.getByTestId("locker-draw-person").click();
    const result = turns.getByTestId("locker-turn-result");
    await expect(result).toBeVisible();
    await expect(result).toBeInViewport();
    await expect(this.page.getByTestId("action-hint")).toBeHidden();
    return result.innerText();
  }

  async configureQueue(classId: string, absent?: string) {
    const settings = await this.openTurnSettings();
    await settings.selectClass(classId);
    await settings.selectMode("queue");
    if (absent !== undefined) await settings.attendance.markAbsent(absent);
    await settings.attendance.save();
    return this.turns;
  }
}
