import { expect, type Locator } from "@playwright/test";

export class TimerSettings {
  private readonly root: Locator;
  private readonly rounds: Locator;
  private readonly workSeconds: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.rounds = root.getByTestId("timer-rounds");
    this.workSeconds = root.getByTestId("timer-work-seconds");
  }

  private async enterDigit(field: Locator, digit: number) {
    await field.press("ControlOrMeta+a");
    await field.press(String(digit));
    await expect(field).toHaveValue(String(digit));
  }

  async expectVisible() {
    await expect(this.root).toBeVisible();
  }

  async expectHidden() {
    await expect(this.root).toBeHidden();
  }

  async expectSaveError() {
    await expect(this.root.getByTestId("form-message")).toBeVisible();
  }

  async expectSaveConflict() {
    await this.expectSaveError();
    await expect(this.root.getByTestId("timer-apply")).toBeDisabled();
  }

  async expectError() {
    await expect(this.root.getByTestId("timer-settings-error")).toBeVisible();
  }

  async expectWorkSecondsFocused() {
    await expect(this.workSeconds).toBeFocused();
  }

  async discardDraftWithPreset(seconds: number) {
    await this.root.getByTestId(`timer-preset-${seconds}`).click();
  }

  async selectPreset(seconds: number) {
    const preset = this.root.getByTestId(`timer-preset-${seconds}`);
    await preset.click();
    await expect(preset).toHaveAttribute("aria-pressed", "true");
  }

  async selectIntervals() {
    await this.root.getByTestId("timer-mode-interval").click();
    await this.expectMode("interval");
    await expect(this.rounds).toBeVisible();
  }

  private async editOnNextClick(input: Locator, text: string) {
    await input.evaluate((field: HTMLInputElement, value) => {
      window.addEventListener(
        "click",
        () => {
          field.value = value;
          field.dispatchEvent(new Event("input", { bubbles: true }));
        },
        { once: true },
      );
    }, text);
  }

  async editWhileSwitchingToIntervals(minutes: number) {
    await this.editOnNextClick(this.root.getByTestId("timer-work-minutes"), String(minutes));
    await this.selectIntervals();
    await this.expectWorkMinutes(minutes);
  }

  async clearRoundsWhileSwitchingToSingle() {
    await this.editOnNextClick(this.rounds, "");
    await this.root.getByTestId("timer-mode-single").click();
    await this.expectMode("single");
    await expect(this.rounds).toBeHidden();
  }

  async expectModeFocused(mode: "single" | "interval") {
    await expect(this.root.getByTestId(`timer-mode-${mode}`)).toBeFocused();
  }

  async expectMode(mode: "single" | "interval") {
    for (const option of ["single", "interval"]) {
      await expect(this.root.getByTestId(`timer-mode-${option}`)).toHaveAttribute(
        "aria-pressed",
        String(mode === option),
      );
    }
  }

  async setDuration(phase: "work" | "rest", minutes: number, seconds: number) {
    await this.enterDigit(this.root.getByTestId(`timer-${phase}-minutes`), minutes);
    await this.enterDigit(this.root.getByTestId(`timer-${phase}-seconds`), seconds);
  }

  async clearWorkSeconds() {
    await this.workSeconds.press("ControlOrMeta+a");
    await this.workSeconds.press("Backspace");
    await expect(this.workSeconds).toHaveValue("");
  }

  async draftWorkSeconds(seconds: number) {
    await this.root.page().bringToFront();
    await this.enterDigit(this.workSeconds, seconds);
  }

  async expectWorkMinutes(minutes: number) {
    await expect(this.root.getByTestId("timer-work-minutes")).toHaveValue(String(minutes));
  }

  async expectWorkSeconds(seconds: number) {
    await expect(this.workSeconds).toHaveValue(String(seconds));
  }

  async draftRounds(rounds: number) {
    await this.enterDigit(this.rounds, rounds);
  }

  async expectRounds(rounds: number) {
    await expect(this.rounds).toHaveValue(String(rounds));
  }

  async expectRoundsFocused() {
    await expect(this.rounds).toBeFocused();
  }

  async apply() {
    await this.root.getByTestId("timer-apply").click();
  }
}
