/// <reference lib="es2025.regexp" />
import { expect, type Page } from "@playwright/test";
import { RosterDialog } from "../components/roster-dialog.ts";

export class SkladyPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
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

  async draftRoster(students: string[]) {
    await this.page.getByTestId("roster-paste").click();
    const dialog = new RosterDialog(this.page.getByTestId("workspace-dialog"));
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
    await this.page.getByTestId("teams-draw").click();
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

  async saveAsClass(name: string, students: string[]) {
    await this.page.getByTestId("roster-summary").click();
    await this.page.getByTestId("roster-save-class").click();
    const dialog = new RosterDialog(this.page.getByTestId("workspace-dialog"));
    await dialog.saveClass(name, students);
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
