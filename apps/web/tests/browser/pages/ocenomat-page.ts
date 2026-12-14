import { expect, type Page } from "@playwright/test";

export class OcenomatPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async open() {
    await this.page.goto("/school/#/ocenomat");
  }

  async expectDoors({ opened, closed }: { opened: number; closed: number }) {
    const doors = this.page.getByTestId("locker-door").filter({ visible: true });
    const check = this.page.getByTestId("locker-opened");
    await expect(doors.filter({ has: check.filter({ visible: true }) })).toHaveCount(opened);
    await expect(doors.filter({ hasNot: check })).toHaveCount(closed);
  }
}
