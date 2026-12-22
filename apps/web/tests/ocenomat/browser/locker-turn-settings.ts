import { expect, type Locator } from "@playwright/test";
import { AttendanceDialog } from "../../participants/browser/attendance-dialog.ts";
import { ConfirmationDialog } from "../../support/browser/confirmation-dialog.ts";

export class LockerTurnSettings {
  private readonly root: Locator;
  readonly attendance: AttendanceDialog;
  readonly dialog: ConfirmationDialog;

  constructor(root: Locator) {
    this.root = root;
    this.attendance = new AttendanceDialog(root);
    this.dialog = new ConfirmationDialog(root);
  }

  async selectClass(id: string) {
    await this.root.getByTestId("locker-roster").selectOption(`class:${id}`);
  }

  async selectLosik(id: string) {
    await this.root.getByTestId("locker-roster").selectOption(`losik:${id}`);
  }

  async refreshClass(id: string) {
    await this.root.getByTestId("locker-roster").selectOption(`refresh:class:${id}`);
  }

  async expectSelectedLosik(id: string) {
    await expect(this.root.getByTestId("locker-roster")).toHaveValue(`losik:${id}`);
  }

  async expectPresentCount(count: number) {
    await expect(this.root.getByTestId("attendance-count")).toHaveText(String(count));
  }

  async expectResetWarning() {
    await expect(this.root.getByTestId("locker-reset-warning")).toContainText("wyczyści kolejkę");
  }

  async expectNoResetWarning() {
    await expect(this.root.getByTestId("locker-reset-warning")).toHaveCount(0);
  }

  async selectMode(mode: "single" | "queue") {
    const radio = this.root.getByTestId(`locker-turn-mode-${mode}`);
    await radio.press("Space");
    await expect(radio).toBeChecked();
  }

  async draftQuickList(names: string[]) {
    await this.root.getByTestId("locker-roster").selectOption("new:ocenomat");
    await this.root.getByTestId("roster-names").fill(names.join("\n"));
  }

  async nameList(name: string) {
    await this.root.getByTestId("locker-name-options").click();
    await this.root.getByTestId("locker-list-name").fill(name);
  }

  async expectAmbiguousRoster() {
    await expect(this.root.getByTestId("attendance-warning")).toBeVisible();
    await expect(this.root.getByTestId("attendance-editor")).toBeHidden();
  }
}
