import { expect, type Page } from "@playwright/test";

export class OcenomatPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async open() {
    await this.page.goto("/school/#/ocenomat");
  }

  async expectLockerProgress(remaining: number, total: number) {
    const progress = this.page.getByText(/^Pozostało skrytek:/);
    await expect(progress).toBeVisible();
    await expect(progress).toHaveText(`Pozostało skrytek: ${remaining} z ${total}`);
  }
}
