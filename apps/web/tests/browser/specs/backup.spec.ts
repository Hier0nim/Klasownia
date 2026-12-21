import { expect } from "@playwright/test";
import { classBackup, lessonBackup, twoSetBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/backup-test.ts";

test.use({ colorScheme: "light" });

test("manual JSON transfer works without browser database access", async ({
  page,
  workspace,
  classes,
}) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("Storage unavailable", "InvalidStateError");
    };
  });
  await classes.open();
  await workspace.restoreBackup(classBackup("Klasa bez bazy"));
  await classes.expectClassVisible("Klasa bez bazy");
  const contents = await workspace.downloadBackup();
  await workspace.reload();
  await classes.expectClassAbsent("Klasa bez bazy");
  await workspace.restoreBackup(contents);
  await classes.expectClassVisible("Klasa bez bazy");
});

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

test("rejecting invalid JSON leaves the current lesson intact", async ({ workspace, ocenomat }) => {
  await workspace.open(lessonBackup());
  await ocenomat.open();
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
  const goodCopy = await workspace.downloadBackup();

  const dialog = await workspace.openDataByKeyboard();
  await dialog.chooseFile("{damaged timer");
  await dialog.expectFileRejected();
  await dialog.closeByEscape();
  const current = JSON.parse(await workspace.downloadBackup());
  expect(current.workspace).toEqual(JSON.parse(goodCopy).workspace);
  expect(current.ocenomat).toEqual(JSON.parse(goodCopy).ocenomat);
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
});

test("restoring from a clean editor closes the replaced set", async ({ workspace, ocenomat }) => {
  await workspace.open(twoSetBackup());
  await ocenomat.open();
  await ocenomat.selectSet("Geometria");
  await ocenomat.editCurrentSet();
  await workspace.restoreBackup(lessonBackup());
  await ocenomat.expectSelectedSet("Ułamki");
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
});

test("deleting a set keeps the other set's queue", async ({ workspace, ocenomat }) => {
  await workspace.open(twoSetBackup());
  await ocenomat.open();
  const turns = await ocenomat.configureQueue("demo");
  await turns.drawQueue();
  await turns.inspectQueue(22);
  const before = JSON.parse(await workspace.downloadBackup());
  await ocenomat.selectSet("Geometria");
  const editor = await ocenomat.editCurrentSet();
  const deletion = await editor.requestDeletion();
  await deletion.confirm();
  await ocenomat.expectDeletionNotice();
  const { workspace: saved } = JSON.parse(await workspace.downloadBackup());
  expect(Object.keys(saved.lockerSessions)).toEqual(["fractions"]);
  expect(saved.lockerSessions.fractions).toEqual(before.workspace.lockerSessions.fractions);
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
