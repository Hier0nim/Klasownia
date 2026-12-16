import { expect, type Locator } from "@playwright/test";

/** Activity links and the state they show before a lesson is opened. */
export class Launcher {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  private get timer() {
    return this.root.getByTestId("launch-cyk");
  }

  async focusTimer() {
    await this.timer.focus();
  }

  async expectTimerFocused() {
    await expect(this.timer).toBeFocused();
  }

  async expectCountdown(time: string) {
    await expect(this.timer.getByTestId("countdown")).toHaveText(time);
  }

  async expectIdleTimer() {
    await expect(this.timer).toBeVisible();
    await expect(this.timer.getByTestId("countdown")).toHaveCount(0);
  }

  async expectGame(stage: "live" | "paused") {
    await expect(this.root.getByTestId("launch-gramy").getByTestId(`game-${stage}`)).toBeVisible();
  }

  async launch(tool: "cyk" | "gramy") {
    await this.root.getByTestId(`launch-${tool}`).press("Enter");
    await expect(this.root).toBeHidden();
  }
}
