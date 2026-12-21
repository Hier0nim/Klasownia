/// <reference lib="es2025.regexp" />
import { expect, type Locator } from "@playwright/test";
import { expectSingleResult } from "../../gramy/browser/game-court.ts";
import { GamePlan } from "../../gramy/browser/game-plan.ts";

/** Keyboard actions in the lesson switcher's list, archive and delete confirmation. */
export class LessonLibrary {
  private readonly root: Locator;

  constructor(root: Locator) {
    this.root = root;
  }

  private row(name: string) {
    const title = this.root
      .page()
      .getByTestId("lesson-name")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.root.getByTestId("lesson-row").filter({ has: title });
  }

  private get input() {
    return this.root.getByTestId("lesson-name-input");
  }

  async expectLessons(names: string[]) {
    const rows = this.root.getByTestId("lesson-row");
    await expect(rows).toHaveCount(names.length);
    await expect(rows.getByTestId("lesson-name")).toHaveText(names);
  }

  async expectCurrent(name: string) {
    await expect(this.row(name).getByTestId("lesson-open")).toHaveAttribute("aria-current", "true");
  }

  async requestCreation() {
    await this.root.getByTestId("lesson-create").press("Enter");
  }

  async expectCreationFailed() {
    const message = this.root.getByTestId("form-message");
    await expect(message).toBeVisible();
    await expect(message).not.toBeEmpty();
    await expect(this.root.getByTestId("lesson-create")).toBeFocused();
  }

  async create() {
    await this.requestCreation();
    await expect(this.root).toBeHidden();
  }

  async copyDivision() {
    await this.root.getByTestId("lesson-copy").click();
    await expect(this.root).toBeHidden();
  }

  async openLesson(name: string) {
    await this.row(name).getByTestId("lesson-open").press("Enter");
    await expect(this.root).toBeHidden();
  }

  async inspectFinishedGame(name: string) {
    await this.root.getByTestId("lesson-tab-finished").press("Enter");
    await this.row(name).getByTestId("lesson-open").press("Enter");
    await expect(this.root.getByTestId("dialog-heading")).toBeFocused();
  }

  async expectMatchWithoutRoster(teams: string[], scores: number[]) {
    await expectSingleResult(this.root, teams, scores);
    await expect(this.root.getByTestId("lesson-teams")).toHaveCount(0);
  }

  async openTournamentPlan() {
    await expect(this.root.getByTestId("game-standings")).toBeVisible();
    const plan = new GamePlan(this.root.getByTestId("game-plan"));
    await plan.open();
    return plan;
  }

  async dismissDetails() {
    await this.root.page().keyboard.press("Escape");
    await expect(this.root).toBeHidden();
  }

  async openOptions(name: string) {
    await this.row(name).getByTestId("options-trigger").press("Enter");
  }

  async expectRenameFocused(name: string) {
    await expect(this.row(name).getByTestId("lesson-rename")).toBeFocused();
  }

  async startFocusedRename() {
    await this.root.page().keyboard.press("Enter");
  }

  async expectNameFocused() {
    await expect(this.input).toBeFocused();
  }

  async search(query: string) {
    await this.root.getByTestId("lesson-search").fill(query);
  }

  async showCurrent() {
    await this.root.getByTestId("lesson-tab-current").click();
  }

  private get classFilter() {
    return this.root.getByTestId("lesson-class-filter");
  }

  async showAllClasses() {
    await this.classFilter.selectOption("*");
  }

  async filterClass(id: string) {
    await this.classFilter.selectOption(`class:${id}`);
  }

  async filterUnassigned() {
    await this.classFilter.selectOption("");
  }

  async close() {
    await this.root.getByTestId("lesson-close").click();
    await expect(this.root).toBeHidden();
  }

  async dismissOptions(name: string) {
    await this.root.page().keyboard.press("Escape");
    await expect(this.row(name).getByTestId("options-panel")).toBeHidden();
    await this.expectOptionsFocused(name);
  }

  async expectListControlsDisabled() {
    for (const id of [
      "lesson-class-filter",
      "lesson-search",
      "lesson-tab-current",
      "lesson-tab-archive",
      "lesson-create",
    ]) {
      await expect(this.root.getByTestId(id)).toBeDisabled();
    }
  }

  async keepRenameAfterClose(draft: string) {
    await this.input.fill(draft);
    await this.root.getByTestId("lesson-close").click();
    const keep = this.root.getByTestId("dialog-keep");
    await expect(keep).toBeFocused();
    await keep.press("Enter");
    await expect(this.input).toHaveValue(draft);
  }

  async cancelRename() {
    await this.root.getByTestId("dialog-cancel").press("Enter");
    await expect(this.root.getByTestId("dialog-keep")).toBeFocused();
    await this.root.getByTestId("dialog-discard").click();
  }

  async expectOptionsFocused(name: string) {
    await expect(this.row(name).getByTestId("options-trigger")).toBeFocused();
  }

  async archive(name: string) {
    await this.openOptions(name);
    await this.row(name).getByTestId("lesson-archive").press("Enter");
  }

  async expectLessonFocused(name: string) {
    await expect(this.row(name).getByTestId("lesson-open")).toBeFocused();
  }

  async requestArchivedDeletion(name: string) {
    await this.root.getByTestId("lesson-tab-archive").press("Enter");
    await this.row(name).getByTestId("lesson-open").press("Enter");
    await this.root.getByTestId("lesson-delete").press("Enter");
  }

  async expectCancelFocused() {
    await expect(this.root.getByTestId("lesson-cancel-delete")).toBeFocused();
  }

  async tabToConfirm() {
    await this.root.page().keyboard.press("Tab");
  }

  async expectConfirmFocused() {
    await expect(this.root.getByTestId("lesson-confirm-delete")).toBeFocused();
  }

  async confirmDeletion() {
    await this.root.page().keyboard.press("Enter");
  }

  async deleteFocusedLesson() {
    await this.root.page().keyboard.press("Enter");
    await this.root.getByTestId("lesson-delete").press("Enter");
    await this.root.getByTestId("lesson-confirm-delete").press("Enter");
  }

  async expectEmptyArchiveFocused() {
    await expect(this.root.getByTestId("lesson-row")).toHaveCount(0);
    await expect(this.root.getByTestId("dialog-heading")).toBeFocused();
  }
}
