import { expect, type Page } from "@playwright/test";
import { GameCourt } from "../components/game-court.ts";
import { GamePlan } from "../components/game-plan.ts";
import { TeamEditor } from "../components/team-editor.ts";
import { LessonLibrary } from "../components/lesson-library.ts";

export class GramyPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  private get courts() {
    return this.page.getByTestId("game-courts-stepper");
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

  async expectSetupVisible() {
    await expect(this.name).toBeVisible();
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
    const editor = await this.editTeams();
    await editor.expectMembers(teams);
    await editor.cancel();
  }

  async editTeams() {
    await this.page.getByTestId("game-edit-teams").click();
    return new TeamEditor(this.page.getByTestId("workspace-dialog"));
  }

  async editTeamsByKeyboard() {
    await this.page.getByTestId("game-edit-teams").press("Enter");
    return new TeamEditor(this.page.getByTestId("workspace-dialog"));
  }

  async expectEditTeamsFocused() {
    await expect(this.page.getByTestId("game-edit-teams")).toBeFocused();
  }

  async setCourtCount(count: number) {
    const quantity = this.courts.getByTestId("game-courts");
    await quantity.press("ControlOrMeta+a");
    await quantity.pressSequentially(String(count));
    await expect(quantity).toHaveValue(String(count));
  }

  async decreaseCourtCountAfterClearing() {
    await this.courts.getByTestId("game-courts").clear();
    await this.decreaseCourtCount();
  }

  async decreaseCourtCount() {
    await this.courts.getByTestId("step-decrease").click();
  }

  async expectCourtCount(count: number) {
    await expect(this.courts.getByTestId("game-courts")).toHaveValue(String(count));
  }

  async expectPlannedMinutes(minutes: number) {
    await expect(this.page.getByTestId("game-preview")).toContainText(
      new RegExp(`\\b${minutes}\\b`),
    );
  }

  async startGame() {
    await this.page.getByTestId("game-start").click();
    return this.followFirstCourt();
  }

  async pauseByKeyboard() {
    await this.page.getByTestId("game-pause").press("Enter");
  }

  async expectPaused() {
    await expect(this.page.getByTestId("game-resume")).toBeVisible();
  }

  async resumeByKeyboard() {
    await this.page.getByTestId("game-resume").press("Enter");
  }

  followFirstCourt() {
    return new GameCourt(this.page.getByTestId("game-court").first());
  }

  async openPlan() {
    const plan = new GamePlan(this.page.getByTestId("game-plan"));
    await plan.open();
    return plan;
  }

  async openLibrary() {
    await this.libraryButton.click();
    return new LessonLibrary(this.page.getByTestId("lesson-library"));
  }
}
