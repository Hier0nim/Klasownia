import { expect, type Page } from "@playwright/test";

export class ClassesPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async open() {
    await this.page.goto("/school/#/klasy");
  }

  async expectClassVisible(name: string) {
    await expect(this.page.getByText(name, { exact: true })).toBeVisible();
  }

  async expectClassAbsent(name: string) {
    await expect(this.page.getByText(name, { exact: true })).toHaveCount(0);
  }
}
