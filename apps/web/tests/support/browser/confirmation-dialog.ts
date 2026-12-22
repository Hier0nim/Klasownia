import { expect, type Locator } from "@playwright/test";

export async function expectSaveError(root: Locator) {
  const message = root.getByTestId("form-message");
  await expect(message).toBeVisible();
  await expect(message).not.toBeEmpty();
}

/** Workspace confirmations can also surface a conflicting save. */
export class ConfirmationDialog {
  private readonly root: Locator;
  private readonly submit: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.submit = root.getByTestId("dialog-submit");
  }

  async expectOpen() {
    await expect(this.root).toBeVisible();
    await expect(this.submit).toBeVisible();
  }

  async dismissByEscape() {
    await this.root.page().keyboard.press("Escape");
    await expect(this.root).toBeHidden();
  }

  async cancel() {
    await this.root.getByTestId("dialog-cancel").click();
    await expect(this.root).toBeHidden();
  }

  async submitDraft() {
    await this.submit.click();
  }

  expectSaveError() {
    return expectSaveError(this.root);
  }

  async confirm() {
    await this.submitDraft();
    await expect(this.root).toBeHidden();
  }

  async expectConflict() {
    await expect(this.submit).toBeDisabled();
    await expect(this.root.getByTestId("dialog-reload")).toBeEnabled();
  }

  async keepDraft() {
    await this.root.getByTestId("dialog-reload").click();
    await this.root.getByTestId("dialog-keep-draft").click();
  }

  async discardAndReload() {
    await this.root.getByTestId("dialog-reload").click();
    await this.root.getByTestId("dialog-discard-draft").click();
    await expect(this.root).toBeHidden();
  }
}
