import { expect } from "@playwright/test";
import { test } from "../../cyk/browser/cyk-test.ts";
import { classBackup } from "../../support/browser/backup-data.ts";

test("opening backups preserves a timer draft and blocks restore", async ({ cyk, workspace }) => {
  const settings = await cyk.open();
  await settings.draftWorkSeconds(7);
  const dialog = await workspace.openDataByKeyboard();
  await dialog.expectDraftProtected();
  await dialog.closeByEscape();
  await settings.expectWorkSeconds(7);
});

test("a phone exports the saved locker set while keeping its open draft", async ({
  workspace,
  ocenomat,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace.open(classBackup("Klasa"));
  await ocenomat.open();
  const editor = await ocenomat.editCurrentSet();
  await editor.draftName("Wersja robocza");
  const dialog = await editor.menu.openBackup();
  await dialog.expectDraftProtected();
  const copy = JSON.parse(await dialog.download());
  expect(copy.ocenomat.machines[0].name).toBe("Ułamki");
  await editor.menu.expectClosedWithTriggerFocused();
  await editor.expectName("Wersja robocza");
});
