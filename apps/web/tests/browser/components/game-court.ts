import { expect, type Locator, type Page } from "@playwright/test";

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

  async expectTeams(home: string, away: string) {
    await expect(this.root).toBeVisible();
    await expect(this.root.getByTestId("court-team-name")).toHaveText([home, away]);
  }

  async expectHidden() {
    await expect(this.root).toBeHidden();
  }

  async expectPaused() {
    await expect(this.root).toBeVisible();
    await expect(this.homePoint).toBeHidden();
    await expect(this.root.getByTestId("court-finish-match")).toBeHidden();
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
    await expect(this.root.getByTestId("court-time")).toHaveText("00:00");
  }

  async finishMatch() {
    await this.root.getByTestId("court-finish-match").click();
  }
}

/** The same read-only result appears on the court and inside a saved lesson. */
export async function expectSingleResult(root: Page | Locator, teams: string[], scores: number[]) {
  const final = root.getByTestId("game-final-score");
  await expect(final).toBeVisible();
  await expect(final.getByTestId("court-team-name")).toHaveText(teams);
  await expect(final.getByTestId("court-tally")).toHaveText(scores.map(String));
  await expect(final.getByTestId("court-add-point")).toHaveCount(0);
  await expect(root.getByTestId("game-plan")).toHaveCount(0);
  await expect(root.getByTestId("game-standings")).toHaveCount(0);
}
