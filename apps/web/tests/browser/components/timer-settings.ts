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

  async discardDraftWithPreset(seconds: number) {
    await this.root.getByTestId(`timer-preset-${seconds}`).click();
  }

  async selectPreset(seconds: number) {
    const preset = this.root.getByTestId(`timer-preset-${seconds}`);
    await preset.click();
    await expect(preset).toHaveAttribute("aria-pressed", "true");
  }

  async selectIntervals() {
    const mode = this.root.getByTestId("timer-mode");
    await mode.selectOption("interval");
    await expect(mode).toHaveValue("interval");
  }

  async setDuration(phase: "work" | "rest", minutes: number, seconds: number) {
    await this.enterDigit(this.root.getByTestId(`timer-${phase}-minutes`), minutes);
    await this.enterDigit(this.root.getByTestId(`timer-${phase}-seconds`), seconds);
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
