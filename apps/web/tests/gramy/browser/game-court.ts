/// <reference lib="es2025.regexp" />
import { expect, type Locator, type Page } from "@playwright/test";
import { ConfirmationDialog } from "../../support/browser/confirmation-dialog.ts";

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

  private get matches() {
    return this.dialog.getByTestId("court-match-list");
  }

  private choice(home: string, away: string) {
    const team = (side: "home" | "away", name: string) =>
      this.root
        .page()
        .getByTestId(`match-${side}-name`)
        .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.matches
      .getByTestId("court-match-choice")
      .filter({ has: team("home", home) })
      .filter({ has: team("away", away) });
  }

  async openMatchPicker(input: "click" | "keyboard" | "touch" = "click") {
    if (input === "touch") await this.picker.tap();
    else if (input === "keyboard") {
      await this.root.page().bringToFront();
      await this.picker.press("Enter");
    } else await this.picker.click();
    await expect(this.matches).toBeVisible();
    return new ConfirmationDialog(this.dialog);
  }

  async expectMatchFocused() {
    const [home, away] = await this.root.getByTestId("court-team-name").allTextContents();
    const selected = this.choice(home, away).getByTestId("court-match");
    await expect(selected).toBeChecked();
    await expect(selected).toBeFocused();
    await expect(selected).toBeInViewport({ ratio: 1 });
  }

  async expectScrollableChoices(count: number) {
    const body = this.dialog.getByTestId("dialog-body");
    await expect(this.matches.getByTestId("court-match")).toHaveCount(count);
    expect(
      await body.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight,
      ),
    ).toBe(true);
    await expect(this.dialog.getByTestId("dialog-submit")).toBeInViewport({ ratio: 1 });
    await expect(this.dialog.getByTestId("dialog-cancel")).toBeInViewport({ ratio: 1 });
  }

  async expectPhoneChoice(home: string, away: string) {
    await expect(this.dialog.getByTestId("dialog-heading")).toBeFocused();
    const row = this.choice(home, away);
    await expect(row.getByTestId("court-match")).toBeChecked();
    await expect(row).toBeInViewport({ ratio: 1 });
  }

  async selectPair(home: string, away: string, input: "touch" | "click" | "arrow-up") {
    const row = this.choice(home, away);
    if (input === "touch") await row.tap();
    else if (input === "click") await row.click();
    else await this.root.page().keyboard.press("ArrowUp");
    await expect(row.getByTestId("court-match")).toBeChecked();
    if (input === "arrow-up") await expect(row.getByTestId("court-match")).toBeFocused();
  }

  async discardMatchChange() {
    await this.dialog.getByTestId("dialog-cancel").click();
    await expect(this.dialog.getByTestId("dialog-keep")).toBeFocused();
    await this.dialog.getByTestId("dialog-discard").press("Enter");
    await expect(this.dialog).toBeHidden();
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
