import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";

/** The same dialog changes its title after validating the selected file. */
export class BackupDialog {
  private readonly root: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.root = page.getByRole("dialog", { name: /^(Kopia zapasowa|Wczytać kopię\?)$/ });
  }

  /** Confirm the validated file and wait for the app to reload the current route. */
  async restore(contents: string) {
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser"),
      this.root.getByRole("button", { name: "Wybierz plik kopii" }).click(),
    ]);
    await chooser.setFiles({
      name: "kopia.json",
      mimeType: "application/json",
      buffer: Buffer.from(contents),
    });
    await expect(this.root.getByRole("heading", { name: "Wczytać kopię?" })).toBeVisible();
    await Promise.all([
      this.page.waitForEvent("domcontentloaded"),
      this.root.getByRole("button", { name: "Wczytaj kopię", exact: true }).click(),
    ]);
  }

  async download(label: "Pobierz kopię" | "Pobierz uszkodzony zapis") {
    const [backup] = await Promise.all([
      this.page.waitForEvent("download"),
      this.root.getByRole("button", { name: label, exact: true }).click(),
    ]);
    const contents = await readFile(await backup.path(), "utf8");
    await this.root.getByRole("button", { name: "Zamknij", exact: true }).click();
    return contents;
  }
}
