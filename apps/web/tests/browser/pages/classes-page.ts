/// <reference lib="es2025.regexp" />
import { expect, type Page } from "@playwright/test";
import { ClassOptions } from "../components/class-options.ts";
import { RosterDialog } from "../components/roster-dialog.ts";

export class ClassesPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  private get workspace() {
    return this.page.getByTestId("workspace-root");
  }

  private get feedback() {
    return this.workspace.getByTestId("activity-feedback");
  }

  private get toast() {
    return this.workspace.getByTestId("workspace-status");
  }

  private get addButton() {
    return this.page.getByTestId("class-add");
  }

  private get search() {
    return this.workspace.getByTestId("class-search");
  }

  private get dialog() {
    return this.page.getByTestId("workspace-dialog");
  }

  private row(name: string) {
    const title = this.page
      .getByTestId("class-name")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.page.getByTestId("class-row").filter({ has: title });
  }

  private options(name: string) {
    return new ClassOptions(this.row(name).getByTestId("options-menu"));
  }

  async open(viewport?: { width: number; height: number }) {
    if (viewport) await this.page.setViewportSize(viewport);
    await this.page.goto("/school/#/klasy");
  }

  async startFirstClass() {
    await this.workspace.getByTestId("class-add-first").click();
    return new RosterDialog(this.dialog);
  }

  async expectFirstClassFocused() {
    await expect(this.workspace.getByTestId("class-add-first")).toBeFocused();
  }

  async searchClasses(query: string) {
    await this.search.fill(query);
  }

  async expectSearchCleared() {
    await expect(this.search).toHaveValue("");
  }

  async clearNoMatches() {
    await expect(this.workspace.getByTestId("class-row")).toHaveCount(0);
    await this.workspace.getByTestId("class-search-clear").press("Enter");
    await expect(this.search).toBeFocused();
    await this.expectSearchCleared();
  }

  async expectDirectory(names: string[]) {
    await expect(this.workspace.getByTestId("class-name")).toHaveText(names);
  }

  async expectOnlyArchive(name: string) {
    await expect(this.search).toHaveCount(0);
    await expect(this.workspace.getByTestId("class-add-first")).toHaveCount(0);
    await expect(this.workspace.getByTestId("class-summary")).toHaveCount(0);
    await expect(this.row(name).getByTestId("class-details")).toBeVisible();
  }

  async editSummary(name: string) {
    await this.row(name).getByTestId("class-summary").press("Enter");
    return new RosterDialog(this.dialog);
  }

  async expectSummaryFocused(name: string) {
    const summary = this.row(name).getByTestId("class-summary");
    await expect(summary).toBeFocused();
    await expect(summary).toBeInViewport({ ratio: 1 });
  }

  /** Check that the top row fits without any horizontal scrolling. */
  async expectRowControlsInView(name: string) {
    const row = this.row(name);
    for (const control of [
      "class-summary",
      "class-launch-losik",
      "class-launch-sklady",
      "class-launch-gramy",
      "options-trigger",
    ]) {
      await expect(row.getByTestId(control)).toBeInViewport({ ratio: 1 });
    }
  }

  async startClass() {
    await this.addButton.click();
    return new RosterDialog(this.dialog);
  }

  async startClassByKeyboard() {
    await this.addButton.press("Enter");
    return new RosterDialog(this.dialog);
  }

  async add(name: string, students: string[]) {
    const editor = await this.startClass();
    await editor.saveClass(name, students);
  }

  async expectNoSaveFeedback() {
    await expect(this.feedback).toBeEmpty();
    await expect(this.toast).toBeHidden();
  }

  async expectSaveFeedback() {
    await expect(this.feedback).toMatchAriaSnapshot("- status: /.+/");
    await expect(this.toast).toBeHidden();
  }

  async expectArchiveToast() {
    await expect(this.toast).toBeVisible();
    await expect(this.toast).toHaveText(/\S/);
  }

  async expectClassVisible(name: string) {
    const title = this.row(name).getByTestId("class-name");
    await expect(title).toBeVisible();
  }

  async expectClassAbsent(name: string) {
    await expect(this.row(name)).toHaveCount(0);
  }

  async resize(viewport: { width: number; height: number }) {
    await this.page.setViewportSize(viewport);
  }

  async expectNoReloadPrompt() {
    await expect(this.page.getByTestId("save-notice")).toHaveCount(0);
  }

  async expectAddFocused() {
    await expect(this.addButton).toBeFocused();
  }

  async focusOptions(name: string) {
    await this.row(name).getByTestId("options-trigger").focus();
  }

  async expectOptionsFocused(name: string) {
    await expect(this.row(name).getByTestId("options-trigger")).toBeFocused();
  }

  async openOptionsAtViewportEdge(name: string) {
    const options = this.options(name);
    await options.openAtViewportEdge();
    return options;
  }

  async editByKeyboard(name: string) {
    await this.options(name).editByKeyboard();
    return new RosterDialog(this.dialog);
  }

  async draftRename(name: string, draft: string) {
    await this.options(name).edit();
    const editor = new RosterDialog(this.dialog);
    await editor.draftName(draft);
    return editor;
  }

  async rename(name: string, replacement: string) {
    const editor = await this.draftRename(name, replacement);
    await editor.submitDraft();
  }

  async launchLosikByKeyboard(name: string) {
    await this.row(name).getByTestId("class-launch-losik").press("Enter");
  }

  async launchGramyByKeyboard(name: string) {
    await this.row(name).getByTestId("class-launch-gramy").press("Enter");
  }

  async archiveByKeyboard(name: string) {
    await this.options(name).archiveByKeyboard();
  }

  async inspectArchiveByKeyboard(name: string) {
    await this.row(name).getByTestId("class-details").press("Enter");
  }

  async expectArchivedRoster(names: string[]) {
    const students = this.dialog.getByTestId("class-student");
    await expect(students).toHaveText(names);
    for (const student of await students.all()) await expect(student).toBeVisible();
  }

  async dismissDetailsByEscape() {
    await this.page.keyboard.press("Escape");
  }

  async expectDetailsFocused(name: string) {
    await expect(this.row(name).getByTestId("class-details")).toBeFocused();
  }

  async restoreByKeyboard(name: string) {
    await this.row(name).getByTestId("class-restore").press("Enter");
  }

  async cancelDeletion(name: string) {
    const opener = this.row(name).getByTestId("class-delete");
    await opener.press("Enter");
    await expect(this.dialog.getByTestId("dialog-submit")).toBeVisible();
    await this.page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  }

  async deleteByKeyboard(name: string) {
    await this.archiveByKeyboard(name);
    await this.deleteArchived(name);
  }

  async deleteArchived(name: string) {
    await this.row(name).getByTestId("class-delete").press("Enter");
    await this.dialog.getByTestId("dialog-submit").press("Enter");
  }

  async expectDeleted(name: string) {
    await this.expectClassAbsent(name);
    await expect(this.page.getByTestId("workspace-main")).toBeFocused();
  }
}
