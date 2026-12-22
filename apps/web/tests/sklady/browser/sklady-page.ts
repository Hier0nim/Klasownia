/// <reference lib="es2025.regexp" />
import { expect, type Page } from "@playwright/test";
import { ToolMenu } from "../../support/browser/tool-menu.ts";
import { LessonLibrary } from "../../activities/browser/lesson-library.ts";
import { AttendanceDialog } from "../../participants/browser/attendance-dialog.ts";
import { RosterChooser, RosterDialog } from "../../participants/browser/roster-dialog.ts";

export class SkladyPage {
  private readonly page: Page;
  readonly chooser: RosterChooser;

  constructor(page: Page) {
    this.page = page;
    this.chooser = new RosterChooser(page.getByTestId("roster-chooser"));
  }

  private get form() {
    return this.page.getByTestId("division-form");
  }

  private get teamCount() {
    return this.form.getByTestId("division-quantity-stepper");
  }

  private get teams() {
    return this.page.getByTestId("team-card");
  }

  private get refresh() {
    return this.page.getByTestId("roster-refresh");
  }

  async open() {
    await this.page.goto("/school/#/sklady");
  }

  async expectLinkedClass(classId: string) {
    await expect(this.page).toHaveURL(/#\/sklady$/);
    await expect(this.page.getByTestId("roster-class-select")).toHaveValue(classId);
  }

  async setTeamCount(count: number) {
    const quantity = this.teamCount.getByTestId("division-quantity");
    await quantity.press("ControlOrMeta+a");
    await quantity.pressSequentially(String(count));
    await expect(quantity).toHaveValue(String(count));
  }

  async switchMode(mode: "size" | "count") {
    const bySize = mode === "size";
    await this.form
      .getByTestId(bySize ? "group-mode-count" : "group-mode-size")
      .press(bySize ? "ArrowRight" : "ArrowLeft");
    const choice = this.form.getByTestId(`group-mode-${mode}`);
    await expect(choice).toBeChecked();
    await expect(choice).toBeFocused();
  }

  async selectPreset(value: number | "pairs") {
    const preset =
      value === "pairs"
        ? this.form.getByTestId("division-pairs")
        : this.form.getByTestId("division-preset").filter({
            has: this.page
              .getByTestId("division-preset-value")
              .filter({ hasText: new RegExp(`^${value}$`) }),
          });
    await preset.press("Enter");
    await expect(preset).toHaveAttribute("aria-pressed", "true");
    await expect(preset).toBeFocused();
  }

  async expectQuantity(value: number) {
    await expect(this.teamCount.getByTestId("division-quantity")).toHaveValue(String(value));
  }

  async expectConstrainedRange(range: string) {
    await expect(this.form.getByTestId("division-range")).toHaveText(range);
    await expect(this.form.getByTestId("division-pin-imbalance")).toBeVisible();
  }

  async expectCurrentCount(count: number) {
    await expect(this.page.getByTestId("division-current-count")).toHaveText(String(count));
  }

  async tryInvalidQuantity(value: number) {
    const quantity = this.teamCount.getByTestId("division-quantity");
    await this.setTeamCount(value);
    await this.form.getByTestId("teams-draw").press("Enter");
    await expect(quantity).toBeFocused();
    await this.expectQuantity(value);
  }

  async toggleSettings() {
    await this.page.getByTestId("division-settings").press("Enter");
  }

  async expectCompactResult() {
    await expect(this.form).toBeHidden();
    await expect(this.page.getByTestId("division-redraw")).toBeVisible();
    await expect(this.page.getByTestId("division-settings")).toBeFocused();
  }

  async scrollToSettings() {
    await this.page
      .getByTestId("division-settings")
      .evaluate((summary) => summary.scrollIntoView());
    expect(await this.page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }

  async expectResultAtTop() {
    await this.expectCompactResult();
    await expect(this.teams.first()).toBeInViewport();
    expect(await this.page.evaluate(() => window.scrollY)).toBe(0);
  }

  async drawByKeyboard() {
    await this.form.getByTestId("teams-draw").press("Enter");
  }

  async redrawCompact() {
    await this.page.getByTestId("division-redraw").press("Enter");
  }

  async showBoardOnPhone() {
    const menu = new ToolMenu(
      this.page.getByTestId("page-heading-sklady").getByTestId("tool-menu"),
    );
    await menu.enterBoard();
    for (const action of [
      "division-settings",
      "division-redraw",
      "division-play",
      "division-edit",
    ]) {
      await expect(this.page.getByTestId(action)).toBeHidden();
    }
  }

  async expectVisibleTeams(teams: string[][]) {
    await expect(this.teams.filter({ visible: true })).toHaveCount(teams.length);
    await this.expectTeamsUnchanged(teams);
  }

  async increaseTeamCountByKeyboard() {
    await this.teamCount.getByTestId("step-increase").press("Enter");
  }

  async decreaseTeamCountByKeyboard() {
    await this.teamCount.getByTestId("step-decrease").press("Enter");
  }

  async submitQuantityImmediately(count: number, newer?: number) {
    // Submit in the same event turn, before the quantity write can complete.
    await this.teamCount.getByTestId("division-quantity").evaluate(
      (field: HTMLInputElement, { count, newer }) => {
        function edit(n: number) {
          field.value = String(n);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        edit(count);
        field.form!.requestSubmit();
        if (newer !== undefined) edit(newer);
      },
      { count, newer },
    );
    if (newer === undefined) await this.answerRedraw("dialog-submit");
  }

  private async answerRedraw(action: "dialog-cancel" | "dialog-submit") {
    const dialog = this.page.getByTestId("workspace-dialog");
    await expect(dialog.getByTestId("division-pin-warning")).toBeVisible();
    await dialog.getByTestId(action).click();
    await expect(dialog).toBeHidden();
  }

  async expectDrawFocused() {
    await expect(this.form.getByTestId("teams-draw")).toBeFocused();
  }

  async cancelRedraw() {
    await this.drawByKeyboard();
    await this.answerRedraw("dialog-cancel");
    await this.expectDrawFocused();
  }

  async confirmRedraw() {
    await this.drawByKeyboard();
    await this.answerRedraw("dialog-submit");
    await expect(this.page.getByTestId("activity-feedback")).not.toBeEmpty();
  }

  async expectPreviewTeamCount(count: number) {
    const preview = this.page.getByTestId("division-preview");
    await expect(preview.getByTestId("division-preview-count")).toHaveText(String(count));
  }

  async expectPreviewWithCountFocused() {
    await expect(this.page.getByTestId("division-preview")).toBeVisible();
    await expect(this.teamCount.getByTestId("division-quantity")).toBeFocused();
  }

  async draw() {
    await this.page.getByTestId("teams-draw").click();
  }

  async drawAndOpenAttendanceImmediately() {
    // Click before IndexedDB can finish the draw, even on a fast machine.
    await this.page.getByTestId("attendance-open").evaluate((button) => {
      document.addEventListener("submit", () => (button as HTMLButtonElement).click(), {
        once: true,
      });
    });
    await this.draw();
    return new AttendanceDialog(this.page.getByTestId("workspace-dialog"));
  }

  async expectNoDraw() {
    await expect(this.teams).toHaveCount(0);
  }

  async expectSavedDraw(teams: string[][]) {
    await this.expectVisibleTeams(teams);
    await expect(this.page.getByTestId("teams-draw")).toBeEnabled();
  }

  async cancelTeamEdit() {
    await this.page.getByTestId("division-edit").click();
    const dialog = this.page.getByTestId("workspace-dialog");
    await expect(dialog).toBeVisible();
    // The first team action has a focus hint that can consume Escape.
    await dialog.getByTestId("dialog-cancel").press("Escape");
    await expect(dialog).toBeHidden();
  }

  async expectEditFocused() {
    await expect(this.page.getByTestId("division-edit")).toBeFocused();
  }

  async sendToGramy() {
    await this.page.getByTestId("division-play").click();
  }

  async openLibraryByKeyboard() {
    await this.page.getByTestId("lesson-switch-sklady").press("Enter");
    return new LessonLibrary(this.page.getByTestId("lesson-library"));
  }

  async draftRoster(students: string[]) {
    const dialog = await this.chooser.startNew();
    await dialog.draftRoster(students);
    return dialog;
  }

  async expectClassAvailable(name: string) {
    const choices = this.page.getByTestId("roster-class-select");
    const option = choices
      .getByTestId("roster-class-option")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    await expect(option).toHaveCount(1);
  }

  async drawFromRoster(students: string[]) {
    const dialog = await this.draftRoster(students);
    await dialog.submitDraft();
    await this.draw();
  }

  /** Preserve team boundaries without including headings or other card text. */
  private async memberships() {
    const teams = await this.teams.all();
    return Promise.all(teams.map((team) => team.getByTestId("team-member").allTextContents()));
  }

  async expectDrawnTeams(count: number) {
    await expect(this.teams).toHaveCount(count);
    return this.memberships();
  }

  async saveAsClass(name: string, corrections: Record<string, string>) {
    await this.page.getByTestId("roster-summary").click();
    await this.page.getByTestId("roster-save-class").click();
    const dialog = new RosterDialog(this.page.getByTestId("workspace-dialog"));
    await dialog.draftName(name);
    for (const [original, correction] of Object.entries(corrections)) {
      await dialog.correctPupil(original, correction);
    }
    await dialog.submitDraft();
    await dialog.expectClosed();
  }

  async expectRefreshAvailable() {
    await expect(this.refresh).toBeVisible();
  }

  async expectTeamsUnchanged(before: string[][]) {
    expect(await this.memberships()).toEqual(before);
  }

  async refreshRoster() {
    await this.refresh.click();
  }

  async expectRefreshedStudents(students: string[]) {
    for (const name of students) {
      const member = this.teams
        .getByTestId("team-member")
        .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
      await expect(member).toBeVisible();
    }
    await expect(this.refresh).toHaveCount(0);
  }
}
