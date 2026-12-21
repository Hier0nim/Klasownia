import { expect, type Locator } from "@playwright/test";

/** The workspace shares one popover between all controls with action hints. */
export class ActionHint {
  private readonly owner: Locator;
  private readonly hint: Locator;

  constructor(owner: Locator) {
    this.owner = owner;
    this.hint = owner.page().getByTestId("action-hint");
  }

  async hoverControl() {
    await this.owner.hover();
  }

  async moveWithinControl() {
    await this.owner.hover({ position: { x: 10, y: 10 } });
  }

  async hoverHint() {
    await this.hint.hover();
  }

  async moveAway() {
    await this.owner.page().mouse.move(1, 1);
  }

  async returnByKeyboard() {
    await this.owner.press("Tab");
    await this.owner.page().keyboard.press("Shift+Tab");
    await this.expectControlFocused();
  }

  async expectVisible() {
    await expect(this.hint).toBeVisible();
    await expect(this.hint).toHaveRole("tooltip");
    await expect(this.hint).toHaveId("action-hint");
    await expect(this.owner).toHaveAttribute("aria-describedby", "action-hint");
    await expect(this.owner).toHaveAccessibleDescription(/\S/);
  }

  async dismissByEscape() {
    await this.owner.page().keyboard.press("Escape");
    await this.expectHidden();
  }

  async expectPopoverHidden() {
    await expect(this.hint).toBeHidden();
  }

  async expectHidden() {
    await this.expectPopoverHidden();
    await expect(this.owner).not.toHaveAttribute("aria-describedby");
    await expect(this.owner).toHaveAccessibleDescription("");
  }

  async expectControlFocused() {
    await expect(this.owner).toBeFocused();
  }
}
