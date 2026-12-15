import { expect, type Locator } from "@playwright/test";
import { ActionHint } from "./action-hint.ts";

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

  async draftGuest(index: number, name: string) {
    const card = this.cards.nth(index);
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

  async expectDraftGuest(index: number, name: string) {
    await expect(this.cards.nth(index).getByTestId("team-editor-guest-input")).toHaveValue(name);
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

  async focusRenameByKeyboard() {
    await expect(this.root).toBeVisible();
    await this.root.getByTestId("dialog-heading").press("Tab");
    await expect(this.root.getByTestId("dialog-dismiss")).toBeFocused();
    await this.root.page().keyboard.press("Tab");
    const rename = this.cards.first().getByTestId("team-editor-rename");
    await expect(rename).toBeFocused();
    const hint = new ActionHint(rename);
    await hint.expectVisible();
    return hint;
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
