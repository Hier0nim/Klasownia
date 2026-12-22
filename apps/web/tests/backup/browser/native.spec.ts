import { expect } from "@playwright/test";
import { test } from "./backup-test.ts";
import { CykPage } from "../../cyk/browser/cyk-page.ts";
import { lessonBackup } from "../../support/browser/backup-data.ts";

test("v3 explains omitted lesson details before a cancellable replacement", async ({
  workspace,
  page,
}) => {
  await workspace.open();
  const { classroom } = JSON.parse(await workspace.downloadBackup());
  const older = { ...JSON.parse(lessonBackup()), version: 3, classroom };
  const dialog = await workspace.openDataByKeyboard();
  await dialog.reviewRestore(JSON.stringify(older));
  await expect(page.getByTestId("data-dialog")).toContainText("nazwy lekcji");
  await dialog.backByKeyboard();
  await dialog.closeByEscape();
  expect(JSON.parse(await workspace.downloadBackup()).classroom).toEqual(classroom);
});

test("one native file restores all five tools after replacing their records", async ({
  workspace,
  losik,
  sklady,
  gramy,
  ocenomat,
  page,
}) => {
  const cyk = new CykPage(page);
  await cyk.open();
  const empty = await workspace.downloadBackup();
  await cyk.startPreset(60);
  await cyk.expectReading("00:59");
  await cyk.pause();
  await cyk.expectPaused();
  await losik.open();
  const winner = await losik.draw();
  await losik.expectWinner(winner!);
  await sklady.open();
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(4);
  await gramy.open();
  await gramy.quickMatch("keyboard");
  await gramy.startGame();
  await page.getByTestId("court-add-point").first().click();
  await gramy.expectScores(1, 0);
  await ocenomat.open();
  const locker = await ocenomat.revealDoor(1);
  await locker.close();
  const copy = await workspace.downloadBackup();
  await workspace.restoreBackup(empty);
  await losik.open();
  await losik.expectNoWinner();
  await workspace.enableDarkTheme();
  await workspace.restoreBackup(copy);
  await workspace.reload();
  await workspace.expectTheme("dark");
  await losik.expectWinner(winner!);
  await sklady.open();
  await sklady.expectSavedDraw(teams);
  await gramy.open();
  await gramy.expectScores(1, 0);
  await cyk.open();
  await cyk.expectPaused();
  await ocenomat.open();
  await expect(page.getByTestId("locker-opened")).toHaveCount(1);
});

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
  const after = await workspace.openDataByKeyboard();
  await after.expectReloadRequired();
  await workspace.reload();
  await losik.expectWinner(winner!);
  expect(JSON.parse(await workspace.downloadBackup()).version).toBe(4);
});

test("an inconsistent directory is rejected before replacement", async ({ workspace, classes }) => {
  await classes.open();
  const copy = JSON.parse(await workspace.downloadBackup());
  expect(Object.keys(copy).sort()).toEqual(["classroom", "format", "savedAt", "version"]);
  copy.classroom.records = copy.classroom.records.filter(
    (row: { target: { kind: string } }) => row.target.kind !== "scope",
  );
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
