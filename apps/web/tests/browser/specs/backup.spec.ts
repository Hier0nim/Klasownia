import { expect } from "@playwright/test";
import { classBackup, lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/backup-test.ts";

test.use({ colorScheme: "light" });

test("a full backup restores classes and lockers without changing the browser theme", async ({
  workspace,
  otherTab,
  classes,
  ocenomat,
}) => {
  await classes.open();
  await otherTab.open();
  await workspace.enableDarkTheme();
  await workspace.expectTheme("dark");
  await otherTab.expectTheme("dark");

  await workspace.restoreBackup(classBackup("Klasa z kopii"));
  await workspace.expectTheme("dark");
  await classes.expectClassVisible("Klasa z kopii");
  await classes.expectClassAbsent("7B · przykład");
  await ocenomat.open();
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
});

test("downloads damaged lesson data and restores a working backup", async ({
  workspace,
  classes,
  ocenomat,
  corruptTimer,
}) => {
  await workspace.open(lessonBackup());
  await ocenomat.open();
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
  const goodCopy = await workspace.downloadBackup();

  const damaged = "{damaged timer";
  await corruptTimer(damaged);
  await workspace.reload();
  const documents = await workspace.downloadDamagedDocuments();
  expect(documents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: "timer", contents: damaged }),
      expect.objectContaining({ key: "cabinet:fractions" }),
    ]),
  );

  await workspace.restoreBackup(goodCopy);
  const repaired = JSON.parse(await workspace.downloadBackup());
  expect(repaired.workspace.timer).toEqual(JSON.parse(goodCopy).workspace.timer);
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
  await classes.open();
  await classes.expectClassVisible("7B · przykład");
});

test("keyboard Back and Escape clear the selected restore without changing the saved class", async ({
  workspace,
  classes,
}) => {
  await workspace.open(classBackup("Obecna"));
  const dialog = await workspace.openDataByKeyboard();
  await dialog.expectNoSyncActions();
  const other = classBackup("Inna");
  await dialog.reviewRestore(other);
  await dialog.backByKeyboard();
  await dialog.reviewRestore(other);
  await dialog.closeByEscape();
  await workspace.expectBackupFocused();
  const reopened = await workspace.openDataByKeyboard();
  await reopened.closeByEscape();
  await classes.open();
  await classes.expectClassVisible("Obecna");
  await classes.expectClassAbsent("Inna");
});
