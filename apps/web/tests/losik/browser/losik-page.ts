import { LessonLibrary } from "../../activities/browser/lesson-library.ts";
import { RosterChooser } from "../../participants/browser/roster-dialog.ts";
import { expect, type Page } from "@playwright/test";

export class LosikPage {
  private readonly page: Page;
  readonly chooser: RosterChooser;

  constructor(page: Page) {
    this.page = page;
    this.chooser = new RosterChooser(page.getByTestId("roster-chooser"));
  }

  private get drawButton() {
    return this.page.getByTestId("draw-person");
  }

  private get reel() {
    return this.page.getByTestId("draw-result").getByTestId("draw-reel");
  }

  private get winner() {
    return this.page.getByTestId("draw-winner");
  }

  async open() {
    await this.page.goto("/school/#/losik");
  }

  async switchToQueueByKeyboard() {
    const single = this.page.getByTestId("picker-mode-single");
    await expect(single).toBeChecked();
    await single.press("ArrowRight");
  }

  async expectQueueMode() {
    await expect(this.page.getByTestId("picker-mode-queue")).toBeChecked();
    await expect(this.page.getByTestId("draw-queue")).toBeVisible();
  }

  async startQueueByKeyboard() {
    await this.page.getByTestId("draw-queue").press("Enter");
  }

  async continueQueueByKeyboard() {
    await this.page.keyboard.press("Enter");
  }

  async expectQueueTurnFocused() {
    await expect(this.page.getByTestId("next-person")).toBeFocused();
    await expect(this.winner).not.toBeEmpty();
    return this.winner.innerText();
  }

  async expectQueueRestartFocused() {
    await expect(this.page.getByTestId("draw-queue")).toBeFocused();
    await this.expectNoWinner();
  }

  async expectNoWinner() {
    await expect(this.winner).toHaveCount(0);
  }

  /** Read the displayed result without requiring a fresh draw control. */
  async visibleWinner() {
    await expect(this.winner).toBeVisible();
    await expect(this.winner).not.toBeEmpty();
    return this.winner.innerText();
  }

  async draw() {
    await this.drawButton.click();
    await expect(this.winner).not.toBeEmpty();
    return this.winner.evaluate((element) => element.textContent);
  }

  /** Read the final card while the committed winner is still hidden. */
  async drawWithReel() {
    await this.drawButton.press("Enter");
    await expect(this.reel).toBeVisible();
    return this.reel.getByTestId("draw-final-card").innerText();
  }

  async expectWinner(name: string) {
    await expect(this.reel).toHaveCount(0);
    await expect(this.winner).toBeVisible();
    await expect(this.winner).toHaveText(name);
    await expect(this.drawButton).toBeEnabled();
  }

  async drawByTouch() {
    await this.drawButton.tap();
  }

  async expectImmediateResult() {
    const result = this.page.getByTestId("draw-result");
    // Read the animation state before waiting for a visible winner could mask a reel.
    expect(await result.evaluate((host) => host.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(this.reel).toHaveCount(0);
    await expect(this.winner).toBeVisible();
    await expect(this.winner).not.toBeEmpty();
  }

  async expectNoTouchHint() {
    const hint = this.page.getByTestId("action-hint");
    await expect(this.drawButton).toBeFocused();
    await expect(hint).toBeAttached();
    await expect(hint).toBeHidden();
    // Advance beyond both the focus and hover delays.
    await this.page.clock.fastForward(651);
    await expect(hint).toBeHidden();
    await expect(this.drawButton).not.toHaveAttribute("aria-describedby");
  }

  async returnToDrawByKeyboard() {
    await this.drawButton.press("Tab");
    await this.page.keyboard.press("Shift+Tab");
  }

  async expectKeyboardHint() {
    await expect(this.drawButton).toBeFocused();
    await this.page.clock.fastForward(400);
    await expect(this.page.getByTestId("action-hint")).toBeVisible();
    await expect(this.drawButton).toHaveAttribute("aria-describedby", "action-hint");
  }

  /** Inspect the lesson roster without applying any attendance changes. */
  async expectPresentStudents(names: string[]) {
    await this.page.getByTestId("attendance-open").click();
    const dialog = this.page.getByTestId("workspace-dialog");
    const students = dialog.getByTestId("attendance-student");
    await expect(students).toHaveText(names);
    for (const student of await students.all()) {
      await expect(student.getByTestId("attendance-present")).toBeChecked();
    }
    await this.page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }

  async openLibraryByKeyboard() {
    await this.page.bringToFront();
    await this.page.getByTestId("lesson-switch-losik").press("Enter");
    return this.expectLessonLibrary();
  }

  async expectLibraryTriggerFocused() {
    await expect(this.page.getByTestId("lesson-switch-losik")).toBeFocused();
  }

  async expectLessonLibrary() {
    const library = this.page.getByTestId("workspace-dialog").getByTestId("lesson-library");
    await expect(this.page).toHaveURL(/#\/losik$/);
    await expect(library).toBeVisible();
    return new LessonLibrary(library);
  }

  async dismissLibraryByEscape() {
    await this.page.keyboard.press("Escape");
  }
}
