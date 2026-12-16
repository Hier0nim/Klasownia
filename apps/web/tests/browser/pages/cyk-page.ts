import { expect, type Locator, type Page } from "@playwright/test";
import { ConfirmationDialog } from "../components/confirmation-dialog.ts";
import { TimerSettings } from "../components/timer-settings.ts";

export class CykPage {
  private readonly page: Page;
  private readonly stage: Locator;
  private readonly settings: TimerSettings;
  private readonly confirmation: ConfirmationDialog;
  private readonly notice: Locator;

  constructor(page: Page) {
    this.page = page;
    this.stage = page.getByTestId("timer-stage");
    this.settings = new TimerSettings(page.getByTestId("timer-settings"));
    this.confirmation = new ConfirmationDialog(page.getByTestId("workspace-dialog"));
    this.notice = page.getByTestId("save-notice");
  }

  async open() {
    await this.page.goto("/school/#/cyk");
    await expect(this.stage).toBeVisible();
    return this.settings;
  }

  async expectSettingsPanel() {
    await this.settings.expectVisible();
    await expect(this.page.getByTestId("timer-settings-open")).toBeHidden();
    await expect(this.page.getByTestId("timer-settings-close")).toBeHidden();
  }

  async expectSheetClosed() {
    await this.settings.expectHidden();
    await expect(this.page.getByTestId("timer-settings-open")).toBeVisible();
  }

  async expectSheetOpen() {
    await this.settings.expectVisible();
    await expect(this.page.getByTestId("timer-settings-close")).toBeVisible();
  }

  async openSheet() {
    await this.page.bringToFront();
    await this.page.getByTestId("timer-settings-open").click();
    await this.expectSheetOpen();
  }

  async closeSheet() {
    await this.page.getByTestId("timer-settings-close").click();
    await this.expectSheetClosed();
  }

  async dismissSheetByEscape() {
    await this.page.keyboard.press("Escape");
    await this.expectSheetClosed();
    await this.expectSheetTriggerFocused();
  }

  async expectSheetTriggerFocused() {
    await expect(this.stage.getByTestId("timer-settings-open")).toBeFocused();
  }

  async expectPending(time: string) {
    const pending = this.page.getByTestId("timer-pending");
    await expect(pending).toBeVisible();
    await expect(pending).toHaveText(time);
  }

  async expectNoDurationPreview() {
    await expect(this.page.getByTestId("timer-pending")).toBeHidden();
  }

  async openFromLauncher() {
    await this.page.goto("/school/#/");
    await this.page.getByTestId("launch-cyk").click();
    await this.expectTimerRoute();
    return this.settings;
  }

  async expectTimerRoute() {
    await expect(this.page).toHaveURL(/#\/cyk$/);
    await expect(this.stage).toBeVisible();
  }

  async requestHome() {
    await this.page.getByTestId("home-link").click();
    await this.confirmation.expectOpen();
    return this.confirmation;
  }

  async expectHomeLinkFocused() {
    await expect(this.page.getByTestId("home-link")).toBeFocused();
  }

  async requestBack() {
    await this.page.goBack();
    await this.confirmation.expectOpen();
    return this.confirmation;
  }

  async returnFromLauncher() {
    await expect(this.page.getByTestId("launcher-heading")).toBeVisible();
    await this.page.goBack();
    await this.expectTimerRoute();
  }

  async start() {
    await this.stage.getByTestId("timer-start").click();
    await this.expectRunning();
  }

  async attemptStartOnBoard() {
    await this.settings.expectHidden();
    await expect(this.stage.getByTestId("timer-settings-open")).toBeHidden();
    await this.stage.getByTestId("timer-start").click();
    await expect(this.page.getByTestId("timer-board-error")).toBeVisible();
    await this.expectReady();
  }

  async startWithMissingSeconds() {
    await this.stage.getByTestId("timer-start").click();
    await this.expectSheetOpen();
    await this.settings.expectWorkSecondsFocused();
  }

  async startWithInvalidSettings() {
    await this.stage.getByTestId("timer-start").click();
    await this.expectSheetOpen();
    await this.settings.expectError();
  }

  async expectRunning() {
    await expect(this.stage.getByTestId("timer-pause")).toBeVisible();
  }

  async expectReady() {
    await expect(this.stage.getByTestId("timer-start")).toBeVisible();
  }

  async pause() {
    await this.stage.getByTestId("timer-pause").click();
  }

  async expectPaused() {
    await expect(this.stage.getByTestId("timer-pause")).toHaveCount(0);
    await expect(this.stage.getByTestId("timer-resume")).toBeVisible();
  }

  async addTenSeconds() {
    await this.stage.getByTestId("timer-add-ten-seconds").click();
  }

  async expectReading(time: string) {
    await expect(this.stage.getByTestId("timer-reading")).toHaveText(time);
  }

  async expectFinished() {
    await expect(this.stage.getByTestId("timer-finished")).toBeVisible();
    await this.expectReading("00:00");
  }

  async expectRest(round: number, total: number) {
    const phase = this.stage.getByTestId("timer-phase-rest");
    await expect(phase).toBeVisible();
    await expect(phase).toHaveText(new RegExp(`^\\D*${round}\\D+${total}\\D*$`));
  }

  async resetFinishedTimer() {
    await this.stage.getByTestId("timer-reset").click();
    await this.expectReady();
  }

  async requestReset() {
    await this.stage.getByTestId("timer-reset").click();
    await this.confirmation.expectOpen();
    return this.confirmation;
  }

  async expectResetFocused() {
    await expect(this.stage.getByTestId("timer-reset")).toBeFocused();
  }

  async requestResume() {
    await this.stage.getByTestId("timer-resume").click();
    await this.confirmation.expectOpen();
    return this.confirmation;
  }

  async expectResumeFocused() {
    await expect(this.stage.getByTestId("timer-resume")).toBeFocused();
  }

  async requestApply() {
    await this.settings.apply();
    await this.confirmation.expectOpen();
    return this.confirmation;
  }

  async expectStageError() {
    await expect(this.page.getByTestId("timer-stage-error")).toBeVisible();
  }

  async expectNewerSave() {
    await expect(this.notice.getByTestId("save-notice-load")).toBeVisible();
  }

  async discardAndReload() {
    await this.notice.getByTestId("save-notice-load").click();
    const dialog = this.page.getByTestId("save-notice-dialog");
    await dialog.getByTestId("save-notice-discard").click();
    await expect(dialog).toBeHidden();
    await expect(this.notice).toHaveCount(0);
  }

  async selectPreset(seconds: number, layout: "sheet" | "panel") {
    if (layout === "sheet") await this.openSheet();
    await this.settings.selectPreset(seconds);
    if (layout === "sheet") await this.expectSheetClosed();
    else await this.expectSettingsPanel();
  }

  async startPreset(seconds: number) {
    await this.settings.selectPreset(seconds);
    await this.start();
  }

  async expectCleanExpiry() {
    await this.expectFinished();
    await expect(this.notice).toHaveCount(0);
  }
}
