import { expect, type Locator, type Page } from "@playwright/test";

/** The editor and the board share a native confirmation dialog. */
export class SetConfirmation {
  private readonly root: Locator;
  private readonly accept: Locator;
  private readonly cancel: Locator;

  constructor(page: Page, action: "confirm" | "discard") {
    this.root = page.getByTestId("set-confirmation");
    this.accept = this.root.getByTestId(
      action === "discard" ? "set-confirm-discard" : "set-confirm",
    );
    this.cancel = this.root.getByTestId("set-cancel");
  }

  async expectOpen() {
    await expect(this.root).toBeVisible();
    await expect(this.accept).toBeVisible();
  }

  async expectCancelFocused() {
    await expect(this.cancel).toBeFocused();
  }

  async trySaveByKeyboard() {
    await this.root.page().keyboard.press("ControlOrMeta+s");
  }

  async dismissByEscape() {
    await this.root.page().keyboard.press("Escape");
    await expect(this.root).toBeHidden();
  }

  async cancelByClick() {
    await this.cancel.click();
    await expect(this.root).toBeHidden();
  }

  async confirm() {
    await this.accept.click();
    await expect(this.root).toBeHidden();
  }

  async confirmByKeyboard() {
    await this.accept.press("Enter");
    await expect(this.root).toBeHidden();
  }
}
