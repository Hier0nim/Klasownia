import { expect, type Locator } from "@playwright/test";
import { expectSaveError } from "../../support/browser/confirmation-dialog.ts";

export class GamePlan {
  private readonly root: Locator;
  private readonly dialog: Locator;
  private readonly homeScore: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.dialog = root.page().getByTestId("workspace-dialog");
    this.homeScore = this.dialog.getByTestId("match-home-score");
  }

  async open() {
    await this.root.getByTestId("game-plan-toggle").click();
  }

  async expectOpen() {
    await expect(this.root).toHaveJSProperty("open", true);
  }

  async expectFixtures(home: string[], away: string[]) {
    await this.expectOpen();
    await expect(this.root.getByTestId("match-home-name")).toHaveText(home);
    await expect(this.root.getByTestId("match-away-name")).toHaveText(away);
  }

  async expectFinalResults(results: string[]) {
    await expect(this.root.getByTestId("match-result")).toHaveText(results);
    await expect(this.root.getByTestId("match-correct-score")).toHaveCount(0);
  }

  async submitHomeCorrection(score: string) {
    await this.openHomeCorrection();
    await this.homeScore.fill(score);
    await this.submitCorrection();
  }

  async expectCorrectionFocused() {
    await expect(this.dialog).toBeVisible();
    await expect(this.homeScore).toBeFocused();
  }

  async openHomeCorrection() {
    await this.root.getByTestId("match-correct-score").click();
    await this.expectCorrectionOpen();
  }

  async editHomeScoreByKeyboard(digit: string) {
    await this.homeScore.press("ControlOrMeta+a");
    await this.homeScore.press(digit);
    await expect(this.homeScore).toHaveValue(digit);
  }

  async submitCorrection() {
    await this.dialog.getByTestId("dialog-submit").click();
  }

  async expectCorrectionOpen() {
    await expect(this.dialog).toBeVisible();
    await expect(this.homeScore).toBeVisible();
  }

  async expectCorrectionClosed() {
    await expect(this.dialog).toBeHidden();
  }

  async expectHomeScore(score: string) {
    await expect(this.homeScore).toHaveValue(score);
  }

  expectCorrectionError() {
    return expectSaveError(this.dialog);
  }

  async replaceHomeScoreByKeyboard(digit: string) {
    await this.editHomeScoreByKeyboard(digit);
    await this.submitCorrection();
  }

  async expectCorrectButtonFocused() {
    await expect(this.root.getByTestId("match-correct-score")).toBeFocused();
  }

  async expectFirstResult(home: number, away: number) {
    await expect(this.root.getByTestId("match-result").first()).toHaveText(`${home} : ${away}`);
  }
}
