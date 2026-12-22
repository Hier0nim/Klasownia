import { expect } from "@playwright/test";
import { failNextWrite } from "../../support/browser/write-failure.ts";
import { test } from "../../support/browser/journey-test.ts";
import { OcenomatPage } from "./ocenomat-page.ts";

test("queue progress is protected before the first locker opens", async ({
  ocenomat,
  page,
  workspace,
}) => {
  await ocenomat.open();
  const turns = await ocenomat.configureQueue("demo");
  await turns.drawQueue();
  const before = await turns.inspectQueue(22);
  const settings = await ocenomat.openTurnSettings();
  await settings.selectMode("single");
  await settings.expectResetWarning();
  await settings.selectMode("queue");
  await settings.expectNoResetWarning();
  await settings.attendance.cancel();
  const editor = await ocenomat.editCurrentSet();
  await editor.draftUrl(1, "https://example.org/nowe");
  await editor.submitDraft();
  await expect(page.getByRole("dialog")).toContainText("kolejkę");
  await page.keyboard.press("Escape");
  await workspace.reload();
  expect(await ocenomat.turns.inspectQueue(22)).toEqual(before);
});

test("Paczkomat keeps returning pupils at the back after changing attendance in Losik", async ({
  ocenomat,
  losik,
  workspace,
}) => {
  await ocenomat.open();
  const turns = await ocenomat.configureQueue("demo");
  await turns.drawQueue();
  const original = await turns.inspectQueue(22);
  await workspace.downloadBackup();
  await losik.open();
  const first = await losik.chooser.openAttendance();
  await first.markAbsent(original[0]!);
  await first.save();
  const second = await losik.chooser.openAttendance();
  await second.markPresent(original[0]!);
  await second.save();
  await ocenomat.open();
  expect(await turns.inspectQueue(22)).toEqual([...original.slice(1), original[0]]);
  await workspace.reload();
  expect(await turns.inspectQueue(22)).toEqual([...original.slice(1), original[0]]);
});

test("creating another set in a second tab keeps the open turn settings usable", async ({
  ocenomat,
  context,
  workspace,
  page,
}) => {
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectClass("demo");
  await settings.selectMode("queue");
  const tab = await context.newPage();
  const other = new OcenomatPage(tab);
  await other.open();
  await tab.getByTestId("locker-create-own").click();
  await tab.getByTestId("set-name-input").fill("Lasy");
  await tab.getByTestId("set-task-url").first().fill("https://example.org/las");
  await tab.getByTestId("set-save").click();
  await other.expectSelectedSet("Lasy");
  await page.bringToFront();
  await settings.attendance.save();
  await workspace.reload();
  await ocenomat.turns.drawQueue();
  await ocenomat.turns.inspectQueue(22);
  await ocenomat.selectSet("Lasy");
  await ocenomat.expectSelectedSet("Lasy");
});

test("a fresh page keeps a created and edited set with its opened locker", async ({
  ocenomat,
  page,
  context,
}) => {
  await ocenomat.open();
  await page.getByTestId("locker-create-own").click();
  await page.getByTestId("set-name-input").fill("Lasy");
  await page.getByTestId("set-task-url").first().fill("https://example.org/las");
  await page.getByTestId("set-save").click();
  await ocenomat.expectSelectedSet("Lasy");

  const editor = await ocenomat.editCurrentSet();
  await editor.draftName("Lasy i łąki");
  await editor.draftTitle(1, "Las i łąka");
  await editor.draftUrl(1, "example.org/las-i-laka");
  await editor.submitDraft();
  await ocenomat.expectSelectedSet("Lasy i łąki");
  const reveal = await ocenomat.revealDoor(1);
  await reveal.expectTask("Las i łąka", "https://example.org/las-i-laka");
  await reveal.close();
  await ocenomat.expectDoors({ opened: 1, closed: 0 });

  const fresh = new OcenomatPage(await context.newPage());
  await fresh.open();
  await fresh.selectSet("Lasy i łąki");
  await fresh.expectSelectedSet("Lasy i łąki");
  await fresh.expectDoors({ opened: 1, closed: 0 });
  const again = await fresh.revealDoor(1);
  await again.expectTask("Las i łąka", "https://example.org/las-i-laka");
  await again.close();
  await fresh.expectOpenedDoorFocused(1);
});

test("a failed set write keeps the draft for retry", async ({ ocenomat, page, workspace }) => {
  await ocenomat.open();
  const editor = await ocenomat.editCurrentSet();
  await editor.draftName("Lasy i łąki");
  await failNextWrite(page);
  await editor.submitDraft();
  await expect(page.getByTestId("workspace-status")).toContainText("Nie udało się zapisać zmian");
  await editor.expectName("Lasy i łąki");
  await editor.submitDraft();
  await ocenomat.expectSelectedSet("Lasy i łąki");
  await workspace.reload();
  await ocenomat.expectSelectedSet("Lasy i łąki");
});

test("a fresh page keeps a new locker round and the saved pupil queue", async ({
  ocenomat,
  page,
  context,
}) => {
  await ocenomat.open();
  await page.getByTestId("locker-create-own").click();
  await page.getByTestId("set-name-input").fill("Kolejka");
  await page.getByTestId("set-task-url").first().fill("https://example.org/kolejka");
  await page.getByTestId("set-save").click();
  await ocenomat.expectSelectedSet("Kolejka");
  const first = await ocenomat.revealDoor(1);
  await first.close();
  await ocenomat.expectDoors({ opened: 1, closed: 0 });

  await ocenomat.startNewRound();
  await ocenomat.expectDoors({ opened: 0, closed: 1 });
  const turns = await ocenomat.configureQueue("demo");
  await turns.drawQueue();
  const queue = await turns.inspectQueue(22);

  const fresh = new OcenomatPage(await context.newPage());
  await fresh.open();
  await fresh.selectSet("Kolejka");
  await fresh.expectSelectedSet("Kolejka");
  await fresh.expectDoors({ opened: 0, closed: 1 });
  expect(await fresh.turns.inspectQueue(22)).toEqual(queue);
  const reveal = await fresh.revealDoor(1);
  await reveal.close();
  await fresh.startNewRound();
  await fresh.expectDoors({ opened: 0, closed: 1 });
  await fresh.open();
  await fresh.turns.drawQueue();
  await fresh.turns.inspectQueue(22);
});

test("a fresh page keeps a deleted set removed", async ({ ocenomat, page, context }) => {
  await ocenomat.open();
  await page.getByTestId("locker-create-own").click();
  await page.getByTestId("set-name-input").fill("Do usunięcia");
  await page.getByTestId("set-task-url").first().fill("https://example.org/usun");
  await page.getByTestId("set-save").click();
  await ocenomat.expectSelectedSet("Do usunięcia");

  const editor = await ocenomat.editCurrentSet();
  const deletion = await editor.requestDeletion();
  await deletion.confirm();
  await ocenomat.expectDeletionNotice();

  const fresh = new OcenomatPage(await context.newPage());
  await fresh.open();
  const picker = await fresh.browseSets();
  await picker.expectSetAbsent("Do usunięcia");
  await picker.expectRows(1);
  await picker.dismissByKeyboard();
});

test("a remote update keeps a dirty editor draft until the teacher reloads", async ({
  ocenomat,
  context,
  page,
}) => {
  await ocenomat.open();
  const editor = await ocenomat.editCurrentSet();
  await editor.draftName("Moja wersja");

  const fresh = new OcenomatPage(await context.newPage());
  await fresh.open();
  const other = await fresh.editCurrentSet();
  await other.draftName("Inna wersja");
  await other.submitDraft();
  await fresh.expectSelectedSet("Inna wersja");

  await page.bringToFront();
  await editor.expectConflict();
  await editor.expectName("Moja wersja");
  await editor.cancelReload();
  await editor.expectName("Moja wersja");
  await editor.discardAndReload();
  await editor.expectName("Inna wersja");
});
