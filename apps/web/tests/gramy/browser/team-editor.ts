/// <reference lib="es2025.regexp" />
import { expect, type Locator, type Page } from "@playwright/test";
import { ActionHint } from "../../support/browser/action-hint.ts";

/** Team positions are zero-based and shift when an empty team is removed. */
export class TeamEditor {
  private readonly root: Locator;
  private readonly cards: Locator;
  private readonly submit: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.cards = root.getByTestId("team-editor-card");
    this.submit = root.getByTestId("dialog-submit");
  }

  static async expectBlockedEdit(page: Page, tool: "sklady" | "gramy") {
    const trigger = page.getByTestId(tool === "sklady" ? "division-edit" : "game-edit-teams");
    await trigger.press("Enter");
    const dialog = page.getByTestId("workspace-dialog");
    await expect(dialog.getByTestId("roster-warning")).toBeVisible();
    await expect(dialog.getByTestId("team-editor-card")).toHaveCount(0);
    await expect(dialog.getByTestId("dialog-submit")).toHaveCount(0);
    await dialog.getByTestId("dialog-cancel").press("Enter");
    await expect(trigger).toBeFocused();
  }

  static async openDivision(page: Page) {
    await page.getByTestId("division-edit").press("Enter");
    const editor = new TeamEditor(page.getByTestId("workspace-dialog"));
    await editor.expectOpen();
    return editor;
  }

  static async openLiveByKeyboard(page: Page) {
    await page.getByTestId("game-edit-teams").press("Enter");
    const editor = new TeamEditor(page.getByTestId("workspace-dialog"));
    await editor.expectOpen();
    await expect(editor.root.getByTestId("team-editor-add")).toHaveCount(0);
    await expect(editor.root.getByTestId("team-editor-remove")).toHaveCount(0);
    return editor;
  }

  private field(id: string, value: string) {
    return this.root
      .page()
      .getByTestId(id)
      .filter({ hasText: new RegExp(`^${RegExp.escape(value)}$`) });
  }

  private team(name: string | number) {
    // Existing structure tests address positions before and after a removal.
    if (typeof name === "number") return this.cards.nth(name);
    return this.cards.filter({ has: this.field("team-editor-name", name) });
  }

  private row(pupil: string) {
    return this.root
      .getByTestId("team-editor-row")
      .filter({ has: this.field("team-editor-member", pupil) });
  }

  /** A random draw determines which named team contains this pupil. */
  async teamOf(pupil: string) {
    return this.cards
      .filter({ has: this.field("team-editor-member", pupil) })
      .getByTestId("team-editor-name")
      .innerText();
  }

  async draftName(team: string, name: string) {
    await this.team(team).getByTestId("team-editor-rename").press("Enter");
    await this.root.getByTestId("team-editor-name-input").fill(name);
  }

  async expectNameFocused(name: string) {
    const field = this.root.getByTestId("team-editor-name-input");
    await expect(field).toBeInViewport();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(name);
  }

  async renameTeam(team: string, name: string) {
    await this.draftName(team, name);
    await this.root.getByTestId("team-editor-name-input").press("Enter");
    await expect(this.team(name).getByTestId("team-editor-rename")).toBeFocused();
  }

  async markAbsent(pupil: string) {
    const attendance = this.row(pupil).getByTestId("team-editor-attendance");
    await attendance.press("Space");
    await expect(attendance).not.toBeChecked();
    await expect(attendance).toBeFocused();
  }

  private destination(name: string) {
    return this.root
      .getByTestId("team-editor-destination")
      .filter({ has: this.field("team-editor-destination-name", name) });
  }

  async cancelMove(pupil: string, initialDestination: string) {
    const member = this.row(pupil).getByTestId("team-editor-member");
    await member.press("Enter");
    await expect(this.destination(initialDestination)).toBeFocused();
    await this.root.getByTestId("team-editor-cancel-move").press("Enter");
    await expect(member).toBeFocused();
  }

  async moveMember(pupil: string, to: string, input: "keyboard" | "touch") {
    const member = this.row(pupil).getByTestId("team-editor-member");
    const target = this.destination(to);
    if (input === "touch") {
      await member.tap();
      await target.tap();
    } else {
      await member.press("Enter");
      await target.press("Enter");
    }
    const moved = this.team(to).getByTestId("team-editor-member").and(member);
    await expect(moved).toBeFocused();
    await expect(moved).toBeInViewport();
  }

  private tab(team: string) {
    return this.root
      .getByTestId("team-editor-tab")
      .filter({ has: this.field("team-editor-tab-name", team) });
  }

  async expectActiveTeam(team: string) {
    await expect(this.tab(team)).toHaveAttribute("aria-pressed", "true");
    await expect(this.cards.filter({ visible: true })).toHaveCount(1);
    await expect(this.team(team)).toBeVisible();
  }

  async switchTeam(team: string) {
    await this.tab(team).press("Enter");
    await this.expectActiveTeam(team);
  }

  async expectShortPair() {
    await expect(this.cards.filter({ visible: true })).toHaveCount(2);
    await expect(this.root.getByTestId("team-editor-tab").filter({ visible: true })).toHaveCount(0);
  }

  async addGuests(team: string, names: string) {
    await this.draftGuest(team, names);
    await this.team(team).getByTestId("team-editor-guest-input").press("Enter");
    await expect(this.team(team).getByTestId("team-editor-add-guest")).toBeFocused();
  }

  async addTeam() {
    await this.root.getByTestId("team-editor-add").click();
  }

  async dragOnlyMemberTo(team: number) {
    await this.root.getByTestId("team-drag").dragTo(this.cards.nth(team));
  }

  async discardChanges() {
    await this.root.getByTestId("dialog-cancel").click();
    await expect(this.root.getByTestId("dialog-keep")).toBeFocused();
    await this.root.getByTestId("dialog-discard").click();
    await expect(this.root).toBeHidden();
  }

  async draftNewTeam(name: string) {
    await this.addTeam();
    await this.cards.last().getByTestId("team-editor-name-input").fill(name);
  }

  async draftGuest(team: number | string, name: string) {
    const card = this.team(team);
    await card.getByTestId("team-editor-add-guest").click();
    await card.getByTestId("team-editor-guest-input").fill(name);
    return card.getByTestId("team-editor-name").innerText();
  }

  async removeEmptyTeam(index: number) {
    await this.cards.nth(index).getByTestId("team-editor-remove").click();
  }

  async expectCount(count: number) {
    await expect(this.cards).toHaveCount(count);
  }

  async expectDraftName(index: number, name: string) {
    await expect(this.cards.nth(index).getByTestId("team-editor-name-input")).toHaveValue(name);
  }

  async expectDraftGuest(team: number | string, name: string) {
    const card = this.team(team);
    await expect(card.getByTestId("team-editor-guest-input")).toHaveValue(name);
  }

  async expectName(index: number, name: string) {
    const heading = this.cards.nth(index).getByTestId("team-editor-name");
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText(name);
  }

  async expectGuest(index: number, name: string) {
    const guest = this.cards.nth(index).getByTestId("team-editor-member");
    await expect(guest).toBeVisible();
    await expect(guest).toHaveText(name);
  }

  async expectMembers(teams: string[][]) {
    await this.expectCount(teams.length);
    for (const [index, members] of teams.entries()) {
      await expect(this.cards.nth(index).getByTestId("team-editor-member")).toHaveText(members);
    }
  }

  private get rename() {
    return this.cards.first().getByTestId("team-editor-rename");
  }

  async editFirstTeamName(input: "keyboard" | "mouse") {
    if (input === "keyboard") await this.rename.press("Enter");
    else await this.rename.click();
    await expect(this.cards.first().getByTestId("team-editor-name-input")).toBeFocused();
    return new ActionHint(this.rename);
  }

  async confirmFirstTeamName() {
    await this.cards.first().getByTestId("team-editor-name-input").press("Enter");
    await expect(this.rename).toBeFocused();
  }

  async focusRenameByKeyboard() {
    await expect(this.root).toBeVisible();
    await this.root.getByTestId("dialog-heading").press("Tab");
    await expect(this.root.getByTestId("dialog-dismiss")).toBeFocused();
    await this.root.page().keyboard.press("Tab");
    await expect(this.root.getByTestId("team-editor-add")).toBeFocused();
    await this.root.page().keyboard.press("Tab");
    await expect(this.rename).toBeFocused();
    return new ActionHint(this.rename);
  }

  async expectOpen() {
    await expect(this.root).toBeVisible();
    await expect(this.root).toHaveJSProperty("open", true);
  }

  async closeByEscape() {
    await this.root.page().keyboard.press("Escape");
    await expect(this.root).toBeHidden();
    await expect(this.root).toHaveJSProperty("open", false);
  }

  async cancel() {
    await this.root.getByTestId("dialog-cancel").click();
    await expect(this.root).toBeHidden();
  }

  async submitDraft() {
    await this.submit.click();
  }

  async save() {
    await this.submitDraft();
    await expect(this.root).toBeHidden();
  }

  async expectSaveConflict() {
    await expect(this.submit).toBeDisabled();
    await expect(this.root.getByTestId("dialog-reload")).toBeEnabled();
  }

  async discardAndReload() {
    await this.root.getByTestId("dialog-reload").click();
    await this.root.getByTestId("dialog-discard-draft").click();
  }

  async expectSaveEnabled() {
    await expect(this.submit).toBeEnabled();
  }
}
