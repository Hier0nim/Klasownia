import { expect } from "@playwright/test";
import { test } from "./backup-test.ts";

test("a failed directory read after replacement preserves the restored draw through reload", async ({
  page,
  workspace,
  losik,
}) => {
  await losik.open();
  const winner = await losik.draw();
  const copy = await workspace.downloadBackup();
  await losik.draw();
  const dialog = await workspace.openDataByKeyboard();
  await dialog.reviewRestore(copy);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === "scopes" && this.transaction.mode === "readonly")
        throw new DOMException("Test read failure", "UnknownError");
      return original.apply(this, args);
    };
  });
  await page.getByTestId("backup-restore").click();
  await expect(page.getByTestId("workspace-status")).toContainText("Wczytano kopię");
  await workspace.reload();
  await losik.expectWinner(winner!);
});

test("an inconsistent directory is rejected before replacement", async ({ workspace, classes }) => {
  await classes.open();
  const copy = JSON.parse(await workspace.downloadBackup());
  copy.workspace.classes = [];
  const dialog = await workspace.openDataByKeyboard();
  await dialog.chooseFile(JSON.stringify(copy));
  await dialog.expectFileRejected();
  await dialog.closeByEscape();
  await classes.expectClassVisible("7B · przykład");
});

test("native restore replaces populated data and retains inactive attendance, lists and the receiving theme", async ({
  page,
  classes,
  workspace,
  losik,
}) => {
  await classes.open();
  await classes.add("6A", ["Adam", "Ewa"]);
  await classes.launchLosikByKeyboard("6A");
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Adam");
  await attendance.draftGuest("Iga");
  await attendance.save();
  const editor = await losik.chooser.startNew();
  await editor.draftRoster(["Ania", "Marta"]);
  await editor.submitDraft();
  await editor.expectClosed();
  await page.getByTestId("roster-summary").click();
  await page.getByRole("button", { name: "Nazwij listę" }).click();
  await page.getByLabel("Nazwa listy").fill("Kółko");
  await page.getByTestId("dialog-submit").click();
  await editor.expectClosed();
  await workspace.reload();
  await expect(page.getByTestId("roster-summary")).toContainText("Kółko");
  const copy = await workspace.downloadBackup();
  await classes.open();
  await classes.add("Po pobraniu", ["Jan"]);
  await workspace.enableDarkTheme();
  await workspace.restoreBackup(copy);
  await workspace.reload();
  await workspace.expectTheme("dark");
  await classes.expectClassAbsent("Po pobraniu");
  await classes.launchLosikByKeyboard("6A");
  const restored = await losik.chooser.openAttendance();
  await restored.expectPresence("Adam", false);
  await restored.expectPresence("Iga", true);
  await page.keyboard.press("Escape");
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-class-select").selectOption({ label: "Kółko" });
  await losik.expectPresentStudents(["Ania", "Marta"]);
});
