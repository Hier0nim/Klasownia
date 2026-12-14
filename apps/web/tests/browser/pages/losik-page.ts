import { expect, type Page } from "@playwright/test";

export class LosikPage {
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async open() {
    await this.page.goto("/school/#/losik");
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

  async expectLessonLibrary() {
    const library = this.page.getByTestId("workspace-dialog").getByTestId("lesson-library");
    await expect(this.page).toHaveURL(/#\/losik$/);
    await expect(library).toBeVisible();
  }

  async dismissLibraryByEscape() {
    await this.page.keyboard.press("Escape");
  }
}
