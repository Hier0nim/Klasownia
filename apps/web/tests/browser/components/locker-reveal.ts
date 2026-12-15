import { expect, type Locator } from "@playwright/test";

export class LockerReveal {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  async expectOpen() {
    await expect(this.root).toBeVisible();
    const qr = this.root.getByTestId("locker-task-qr");
    await expect(qr).toBeVisible();
    await expect(qr).toHaveJSProperty("childElementCount", 1);
  }

  async expectTask(title: string, url: string) {
    const name = this.root.getByTestId("locker-task-name");
    await expect(name).toBeVisible();
    await expect(name).toHaveText(title);
    await expect(this.root.getByTestId("locker-task-link")).toHaveAttribute("href", url);
  }

  async dismissByEscape() {
    await this.root.page().bringToFront();
    await this.root.page().keyboard.press("Escape");
    await expect(this.root).toBeHidden();
  }

  async close() {
    await this.root.getByTestId("locker-reveal-close").click();
    await expect(this.root).toBeHidden();
  }
}
