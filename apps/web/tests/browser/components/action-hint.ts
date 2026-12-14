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

  async hoverHint() {
    await this.hint.hover();
    // Cross the 180 ms leave delay while the pointer stays on the popover.
    await this.owner.page().clock.fastForward(200);
  }

  async focusWithoutHover() {
    await this.owner.page().mouse.move(1, 1);
    await this.owner.focus();
  }

  async expectVisible() {
    await expect(this.hint).toBeVisible();
    await expect(this.hint).toHaveId("action-hint");
    await expect(this.owner).toHaveAttribute("aria-describedby", "action-hint");
    await expect(this.owner).toHaveAccessibleDescription(/\S/);
  }

  async dismissByEscape() {
    await this.owner.page().keyboard.press("Escape");
    await expect(this.hint).toBeHidden();
    await expect(this.owner).not.toHaveAttribute("aria-describedby");
    await expect(this.owner).toHaveAccessibleDescription("");
  }

  async expectControlFocused() {
    await expect(this.owner).toBeFocused();
  }
}
