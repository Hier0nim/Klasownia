import { expect, type Locator } from "@playwright/test";

/** The trigger and its popover belong to the same class row. */
export class ClassOptions {
  private readonly trigger: Locator;
  private readonly panel: Locator;

  constructor(root: Locator) {
    this.trigger = root.getByTestId("options-trigger");
    this.panel = root.getByTestId("options-panel");
  }

  async editByKeyboard() {
    await this.trigger.press("Enter");
    await this.panel.getByTestId("class-edit").press("Enter");
  }

  async edit() {
    await this.trigger.click();
    await this.panel.getByTestId("class-edit").click();
  }

  async archiveByKeyboard() {
    await this.trigger.press("Enter");
    await this.panel.getByTestId("class-archive").press("Enter");
  }

  /** Pin the trigger to the lower left so the menu must flip above it. */
  async openAtViewportEdge() {
    await this.trigger.evaluate((button) => {
      Object.assign(button.style, { position: "fixed", left: "4px", bottom: "4px" });
    });
    await this.trigger.press("Enter");
  }

  async expectOpenAboveTrigger(viewportWidth: number) {
    await expect(this.panel).toBeVisible();
    expect(await this.panel.evaluate((panel) => panel.matches(":popover-open"))).toBe(true);
    await expect(this.panel.getByTestId("class-edit")).toBeFocused();
    await expect
      .poll(async () => {
        const [anchor, menu] = await Promise.all([
          this.trigger.boundingBox(),
          this.panel.boundingBox(),
        ]);
        if (!anchor || !menu) return false;
        const gap = anchor.y - menu.y - menu.height;
        return menu.x >= 0 && menu.x + menu.width <= viewportWidth && gap >= 0 && gap < 24;
      })
      .toBe(true);
  }

  async dismissByEscape() {
    await this.trigger.page().keyboard.press("Escape");
  }

  async expectClosedWithTriggerFocused() {
    await expect(this.panel).toBeHidden();
    expect(await this.panel.evaluate((panel) => panel.matches(":popover-open"))).toBe(false);
    await expect(this.trigger).toBeFocused();
  }
}
