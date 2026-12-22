/// <reference lib="es2025.regexp" />
import { expect, type Locator } from "@playwright/test";
import { SetEditor } from "./set-editor.ts";

/** The standalone library and the board picker share the same rows. */
export class SetLibrary {
  private readonly root: Locator;
  private readonly filter: Locator;

  constructor(root: Locator) {
    this.root = root;
    this.filter = root.getByTestId("set-search");
  }

  private row(name: string) {
    const title = this.root
      .page()
      .getByTestId("set-name")
      .filter({ hasText: new RegExp(`^${RegExp.escape(name)}$`) });
    return this.root.getByTestId("set-row").filter({ has: title });
  }

  async expectSetAbsent(name: string) {
    await expect(this.row(name)).toHaveCount(0);
  }

  async expectRows(count: number) {
    await expect(this.root.getByTestId("set-row")).toHaveCount(count);
  }

  async expectNoSearch() {
    await expect(this.filter).toBeHidden();
  }

  async search(query: string) {
    await this.filter.fill(query);
  }

  async expectNoMatches() {
    await this.expectRows(0);
    await expect(this.root.getByTestId("set-no-matches")).toBeVisible();
    await expect(this.filter).toBeFocused();
  }

  async expectCurrent(name: string) {
    await expect(this.row(name).getByTestId("set-open")).toHaveAttribute("aria-current", "true");
  }

  async expectTasks(name: string, total: number, opened = 0) {
    const pattern = opened ? `^\\D*${opened}\\D+${total}\\D*$` : `^${total}\\D+$`;
    await expect(this.row(name).getByTestId("set-count")).toHaveText(new RegExp(pattern));
  }

  async expectEditable(name: string) {
    await expect(this.row(name).getByTestId("set-edit")).toBeVisible();
  }

  async open(name: string, input: "mouse" | "keyboard" | "touch" = "mouse") {
    const button = this.row(name).getByTestId("set-open");
    if (input === "touch") await button.tap();
    else if (input === "keyboard") await button.press("Enter");
    else await button.click();
  }

  async edit(name: string) {
    await this.row(name).getByTestId("set-edit").click();
    const editor = this.root.page().getByTestId("set-editor");
    await expect(editor).toBeVisible();
    return new SetEditor(editor);
  }

  async dismissByKeyboard() {
    await this.root.getByTestId("dialog-dismiss").press("Escape");
    await expect(this.root).toBeHidden();
  }
}
