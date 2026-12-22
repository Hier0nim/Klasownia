/// <reference lib="es2025.regexp" />
import { expect, type Locator } from "@playwright/test";

export class AttendanceDialog {
  private readonly root: Locator;
  private readonly editor: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.editor = root.getByTestId("attendance-editor");
  }

  private get guest() {
    return this.editor.getByTestId("attendance-guest-input");
  }

  private presence(name: string) {
    const field = this.root
      .page()
      .getByTestId("attendance-name")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.editor
      .getByTestId("attendance-student")
      .filter({ has: field })
      .getByTestId("attendance-present");
  }

  async markAbsent(name: string) {
    await this.presence(name).uncheck();
  }

  async markPresent(name: string) {
    await this.presence(name).check();
  }

  async expectPresence(name: string, checked: boolean) {
    await expect(this.presence(name)).toBeChecked({ checked });
  }

  async search(query: string) {
    await this.editor.getByTestId("attendance-search").fill(query);
  }

  async expectVisiblePupils(count: number) {
    await expect(
      this.editor.getByTestId("attendance-student").filter({ visible: true }),
    ).toHaveCount(count);
  }

  async toggleMatches() {
    await this.editor.getByTestId("attendance-bulk").click();
  }

  async openGuestInput() {
    await this.editor.getByTestId("attendance-guest-toggle").click();
  }

  async draftGuest(name: string) {
    await this.openGuestInput();
    await this.guest.fill(name);
  }

  async expectPendingGuest(name: string) {
    await expect(this.guest).toHaveValue(name);
  }

  async enterGuest(name: string) {
    await this.guest.fill(name);
    await this.guest.press("Enter");
  }

  async submitInvalidBatch() {
    await this.root.getByTestId("dialog-submit").click();
  }

  async expectRejectedGuest(name: string) {
    await expect(this.guest).toBeFocused();
    await expect(this.editor.getByTestId("attendance-guest-error")).toBeInViewport({ ratio: 1 });
    await expect(this.guest).toHaveValue(name);
  }

  async expectGuestAdded(name: string) {
    await this.expectPresence(name, true);
    await expect(this.editor.getByTestId("attendance-guest-toggle")).toBeFocused();
  }

  async cancel() {
    await this.root.getByTestId("dialog-cancel").click();
    await expect(this.root).toBeHidden();
  }

  async discardPendingGuest() {
    await this.guest.press("Escape");
    await expect(this.root.getByTestId("dialog-keep")).toBeFocused();
    await this.root.getByTestId("dialog-discard").click();
    await expect(this.root).toBeHidden();
  }

  async save() {
    await this.root.getByTestId("dialog-submit").click();
    await expect(this.root).toBeHidden();
  }
}
