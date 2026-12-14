import { expect, type Page } from "@playwright/test";
import { LessonLibrary } from "../components/lesson-library.ts";

export class GramyPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  private get name() {
    return this.page.getByTestId("game-name");
  }

  private get classSelect() {
    return this.page.getByTestId("game-class");
  }

  private get libraryButton() {
    return this.page.getByTestId("lesson-switch-gramy");
  }

  async open() {
    await this.page.goto("/school/#/gramy");
  }

  async requestTeams(name: string, classId: string) {
    await this.name.fill(name);
    await this.classSelect.selectOption(classId);
    await this.page.getByTestId("game-draw-teams").click();
  }

  async typeDraftName(name: string) {
    await this.name.fill("");
    await this.name.pressSequentially(name);
  }

  async expectDraftName(name: string) {
    await expect(this.name).toHaveValue(name);
    const title = this.libraryButton.getByTestId("lesson-name");
    await expect(title).toBeVisible();
    await expect(title).toHaveText(name.trim());
  }

  async expectClass(classId: string) {
    await expect(this.classSelect).toHaveValue(classId);
  }

  /** The draft lists team names. Open its editor to verify who is on each team. */
  async expectDraftTeams(teams: string[][]) {
    await expect(this.page).toHaveURL(/#\/gramy$/);
    await expect(this.page.getByTestId("game-team")).toHaveCount(teams.length);
    await this.page.getByTestId("game-edit-teams").click();
    const dialog = this.page.getByTestId("workspace-dialog");
    const cards = dialog.getByTestId("team-editor-card");
    await expect(cards).toHaveCount(teams.length);
    for (const [index, card] of (await cards.all()).entries()) {
      await expect(card.getByTestId("team-editor-member")).toHaveText(teams[index]);
    }
    await dialog.getByTestId("dialog-cancel").click();
    await expect(dialog).toBeHidden();
  }

  async openLibrary() {
    await this.libraryButton.click();
    return new LessonLibrary(this.page.getByTestId("lesson-library"));
  }
}
