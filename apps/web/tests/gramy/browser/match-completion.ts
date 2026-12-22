import { expect, type Locator, type Page } from "@playwright/test";
import { ConfirmationDialog } from "../../support/browser/confirmation-dialog.ts";

/** A single live court and the sole completed result in its plan. */
export class MatchCompletion {
  private readonly main: Locator;
  private readonly court: Locator;
  private readonly finish: Locator;
  private readonly plan: Locator;
  private readonly dialog: Locator;

  constructor(page: Page) {
    this.main = page.getByTestId("workspace-main");
    this.court = this.main.getByTestId("game-court");
    this.finish = this.court.getByTestId("court-finish-match");
    this.plan = this.main.getByTestId("game-plan");
    this.dialog = page.getByTestId("workspace-dialog");
  }

  async requestFinish() {
    await this.finish.page().bringToFront();
    await this.finish.press("Enter");
    await expect(this.dialog.getByTestId("dialog-heading")).toBeFocused();
    return new ConfirmationDialog(this.dialog);
  }

  async expectCancelled() {
    await expect(this.finish).toBeFocused();
    await expect(this.plan.getByTestId("match-result")).toHaveCount(0);
  }

  async expectSaveFailed() {
    await expect(this.dialog.getByTestId("form-message")).toBeVisible();
    await expect(this.dialog.getByTestId("dialog-submit")).toBeEnabled();
    await expect(this.plan.getByTestId("match-result")).toHaveCount(0);
  }

  async expectCompleted() {
    await expect(this.court.getByTestId("court-start-clock")).toBeFocused();
    await expect(this.plan.getByTestId("match-result")).toHaveCount(1);
  }

  async expectFinished() {
    await expect(this.main).toBeFocused();
    await expect(this.main.getByTestId("game-replay")).toBeVisible();
    await expect(this.court).toHaveCount(0);
  }

  async finishRunningMatch() {
    await this.court.getByTestId("court-start-clock").click();
    await expect(this.court.getByTestId("court-pause-clock")).toBeVisible();
    await this.finish.press("Enter");
    await expect(this.dialog).toBeHidden();
    await expect(this.court.getByTestId("court-start-clock")).toBeFocused();
  }

  async openCorrection(home: string, away: string) {
    await this.plan.getByTestId("match-correct-score").press("Enter");
    await expect(this.dialog.getByTestId("match-home-score")).toHaveAccessibleName(home);
    await expect(this.dialog.getByTestId("match-away-score")).toHaveAccessibleName(away);
  }

  async correctScore(home: number, away: number) {
    for (const [side, score] of [
      ["home", home],
      ["away", away],
    ] as const) {
      const field = this.dialog.getByTestId(`match-${side}-score`);
      await field.press("ControlOrMeta+a");
      await field.pressSequentially(String(score));
      await expect(field).toHaveValue(String(score));
    }
    await this.dialog.getByTestId("dialog-submit").click();
    await expect(this.plan.getByTestId("match-correct-score")).toBeFocused();
  }

  async expectResult(home: number, away: number) {
    await expect(this.plan.getByTestId("match-result")).toHaveText(`${home} : ${away}`);
  }
}
