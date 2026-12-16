import { expect, type Locator } from "@playwright/test";

export class LockerTurns {
  private readonly root: Locator;
  private readonly draw: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.draw = root.getByTestId("locker-draw-queue");
  }

  async expectReadyToDraw() {
    await expect(this.draw).toBeVisible();
    await expect(this.root.getByTestId("locker-queue")).toBeHidden();
  }

  async deferByKeyboard() {
    await this.root.getByTestId("locker-defer").press("Enter");
  }

  async drawByKeyboard() {
    await this.draw.press("Enter");
  }

  async expectLastPupil(name: string) {
    await expect(this.root.getByTestId("locker-finish-queue")).toBeFocused();
    await expect(this.root.getByTestId("locker-turn-result")).toHaveText(name);
  }

  async finishByKeyboard() {
    await this.root.page().keyboard.press("Enter");
  }

  async expectFinished() {
    await expect(this.draw).toBeFocused();
    await expect(this.root.getByTestId("locker-queue-finished")).toBeVisible();
    await expect(this.root.getByTestId("locker-queue")).toBeHidden();
  }

  async drawQueue() {
    await this.draw.click();
    await expect(this.root.getByTestId("locker-queue")).toBeVisible();
  }

  async inspectQueue(count: number) {
    await this.root.getByTestId("locker-queue").click();
    const dialog = this.root.page().getByTestId("workspace-dialog");
    const pupils = dialog.getByTestId("queue-pupil");
    await expect(pupils).toHaveCount(count);
    const names = await pupils.allTextContents();
    await dialog.getByTestId("dialog-cancel").click();
    await expect(dialog).toBeHidden();
    return names;
  }
}
