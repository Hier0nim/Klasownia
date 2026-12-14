import { expect, type Locator } from "@playwright/test";

export class GameCourt {
  private readonly root: Locator;
  private readonly picker: Locator;
  private readonly homePoint: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.picker = root.getByTestId("court-pick-match");
    this.homePoint = root.getByTestId("court-add-point").first();
  }

  private get dialog() {
    return this.root.page().getByTestId("workspace-dialog");
  }

  async openMatchPicker() {
    await this.picker.click();
  }

  async expectMatchFocused() {
    await expect(this.dialog.getByTestId("court-match")).toBeFocused();
  }

  async cancelMatchByKeyboard() {
    await this.root.page().keyboard.press("Escape");
  }

  async confirmCurrentMatch() {
    await this.openMatchPicker();
    await this.dialog.getByTestId("dialog-submit").click();
  }

  async expectPickerFocused() {
    await expect(this.picker).toBeFocused();
  }

  async startClock() {
    await this.root.getByTestId("court-start-clock").click();
  }

  async expectClockRunning() {
    await expect(this.root.getByTestId("court-pause-clock")).toBeVisible();
  }

  async focusHomePoint() {
    await this.homePoint.focus();
  }

  async expectHomePointFocused() {
    await expect(this.homePoint).toBeFocused();
  }

  async scoreHomePoint() {
    await this.homePoint.click();
  }

  async scoreHomePointByKeyboard() {
    await this.homePoint.press("Enter");
  }

  async expectHomeScore(score: number) {
    await expect(this.root.getByTestId("court-tally").first()).toHaveText(String(score));
  }

  async expectExpired() {
    await expect(this.root.getByTestId("court-expired")).toBeVisible();
  }

  async finishMatch() {
    await this.root.getByTestId("court-finish-match").click();
  }
}
