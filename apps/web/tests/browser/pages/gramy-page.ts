import { expect, type Page } from "@playwright/test";
import { ConfirmationDialog } from "../components/confirmation-dialog.ts";
import { expectSingleResult, GameCourt } from "../components/game-court.ts";
import { GamePlan } from "../components/game-plan.ts";
import { RosterDialog } from "../components/roster-dialog.ts";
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

  private get settingsToggle() {
    return this.page.getByTestId("game-meta-toggle");
  }

  async expectSetupVisible() {
    await expect(this.settingsToggle).toBeVisible();
  }

  async newGameByKeyboard() {
    await this.page.getByTestId("game-new").press("Enter");
    await expect(this.page.getByTestId("game-quick")).toBeFocused();
  }

  async expectChooser() {
    await expect(this.name).toBeHidden();
    await expect(this.page.getByTestId("game-team")).toHaveCount(0);
    for (const id of ["game-quick", "game-draw-teams", "game-edit-teams"]) {
      await expect(this.page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    }
  }

  async quickMatch(input: "touch" | "keyboard") {
    const quick = this.page.getByTestId("game-quick");
    if (input === "touch") await quick.tap();
    else await quick.press("Enter");
    await this.expectEditTeamsFocused();
  }

  async replayByKeyboard() {
    await this.page.getByTestId("game-replay").press("Enter");
    await this.expectEditTeamsFocused();
  }

  async expectSingleMatch(minutes: number) {
    await expect(this.page.getByTestId("game-team")).toHaveCount(2);
    await expect(this.courts).toHaveCount(0);
    await expect(this.page.getByTestId("game-duration")).toHaveCount(0);
    await expect(this.page.getByTestId("game-minutes")).toHaveValue(String(minutes));
    await expect(this.page.getByTestId("game-start")).toBeInViewport({ ratio: 1 });
  }

  async expectScores(home: number, away: number) {
    const court = this.page.getByTestId("game-court");
    await expect(court.getByTestId("court-tally")).toHaveText([String(home), String(away)]);
  }

  async openClassSettings() {
    await this.page.bringToFront();
    await this.settingsToggle.press("Enter");
    await expect(this.classSelect).toBeVisible();
  }

  async editLinkedClass() {
    await this.page.getByTestId("roster-edit").press("Enter");
    const dialog = new RosterDialog(this.page.getByTestId("workspace-dialog"));
    await dialog.expectOpen();
    return dialog;
  }

  async expectNoReloadPrompt() {
    await expect(this.page.getByTestId("save-notice")).toHaveCount(0);
  }

  async expectClassEditFocused() {
    await expect(this.page.getByTestId("roster-edit")).toBeFocused();
  }

  async expectNoClassActions() {
    await expect(this.page.getByTestId("roster-edit")).toHaveCount(0);
    await this.expectNoRosterRefresh();
  }

  async expectNoRosterRefresh() {
    await expect(this.page.getByTestId("roster-refresh")).toHaveCount(0);
  }

  async expectRosterRefresh() {
    await expect(this.page.getByTestId("roster-refresh")).toBeVisible();
  }

  async requestRosterRefresh() {
    await this.page.getByTestId("roster-refresh").press("Enter");
    return new RosterDialog(this.page.getByTestId("workspace-dialog"));
  }

  async requestClassChange(classId: string) {
    await this.classSelect.focus();
    await this.classSelect.selectOption(classId);
    const root = this.page.getByTestId("workspace-dialog");
    await expect(root.getByTestId("dialog-heading")).toBeFocused();
    return new ConfirmationDialog(root);
  }

  async expectClassFocused() {
    await expect(this.classSelect).toBeFocused();
  }

  async requestTeams(name: string, classId: string) {
    await this.openClassSettings();
    await this.name.fill(name);
    await this.classSelect.selectOption(classId);
    await this.page.getByTestId("game-draw-teams").click();
  }

  async typeDraftName(name: string) {
    await this.openClassSettings();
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
    await this.page.bringToFront();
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

  private courtNumber(number: number) {
    return this.page.getByTestId("court-number").filter({ hasText: new RegExp(`^${number}$`) });
  }

  private courtSwitch(number: number) {
    return this.page
      .getByTestId("court-switch")
      .getByTestId("court-switch-button")
      .filter({ has: this.courtNumber(number) });
  }

  async switchCourt(number: number) {
    const button = this.courtSwitch(number);
    await button.press("Enter");
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    return new GameCourt(
      this.page.getByTestId("game-court").filter({ has: this.courtNumber(number) }),
    );
  }

  async expectRunningIndicator(number: number, running: boolean) {
    await expect(this.courtSwitch(number).getByTestId("court-running")).toHaveCount(
      running ? 1 : 0,
    );
  }

  async expectAllCourts(count: number) {
    await expect(this.page.getByTestId("court-switch")).toBeHidden();
    await expect(this.page.getByTestId("game-court").filter({ visible: true })).toHaveCount(count);
  }

  async expectSingleResult(teams: string[], scores: number[]) {
    await expectSingleResult(this.page, teams, scores);
  }

  async expectFinalStandings(teams: string[], points: number[]) {
    await expect(this.page.getByTestId("game-court")).toHaveCount(0);
    const table = this.page.getByTestId("game-standings");
    await expect(table).toBeVisible();
    await expect(table.getByTestId("standing-name")).toHaveText(teams);
    await expect(table.getByTestId("standing-points")).toHaveText(points.map(String));
  }

  async openPlan() {
    const plan = new GamePlan(this.page.getByTestId("game-plan"));
    await plan.open();
    return plan;
  }

  async expectLibraryTriggerFocused() {
    await expect(this.libraryButton).toBeFocused();
  }

  async openLibrary() {
    await this.libraryButton.click();
    return new LessonLibrary(this.page.getByTestId("lesson-library"));
  }
}
