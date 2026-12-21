import { expect, type Locator } from "@playwright/test";
import { AttendanceDialog } from "../../participants/browser/attendance-dialog.ts";

export class LockerTurnSettings {
  private readonly root: Locator;
  readonly attendance: AttendanceDialog;

  constructor(root: Locator) {
    this.root = root;
    this.attendance = new AttendanceDialog(root);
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

  async expectAmbiguousRoster() {
    await expect(this.root.getByTestId("attendance-warning")).toBeVisible();
    await expect(this.root.getByTestId("attendance-editor")).toBeHidden();
  }
}
