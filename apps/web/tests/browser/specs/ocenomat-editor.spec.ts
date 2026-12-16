import { expect } from "@playwright/test";
import { createBackup, parseBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/ocenomat-test.ts";

test.describe("task Undo", () => {
  test.beforeEach(async ({ board, page }) => {
    await board.expectDoors({ opened: 1, closed: 1 });
    // The notice must disappear with the draft, not when its timeout expires.
    const start = Date.UTC(2026, 11, 9);
    await page.clock.install({ time: start - 1_000 });
    await page.clock.pauseAt(start);
  });

  test("disappears when the teacher discards changes on the board", async ({ board }) => {
    const editor = await board.editCurrentSet();
    await editor.removeLastTask();
    await editor.discardToBoard();
    await board.expectDoors({ opened: 1, closed: 1 });
    await editor.expectRemovalDismissed();
  });

  test("disappears when a newer save replaces the draft in place", async ({
    board,
    otherBoard,
  }) => {
    const editor = await board.editCurrentSet();
    await editor.draftName("Roboczy zestaw");
    const other = await otherBoard.editCurrentSet();
    await other.draftName("Nowszy zestaw");
    await other.submitDraft();
    await otherBoard.expectSelectedSet("Nowszy zestaw");
    await editor.submitDraft();
    await editor.expectConflict();
    await editor.removeLastTask();
    await editor.discardAndReload();
    await editor.expectName("Nowszy zestaw");
    await editor.expectTaskCount(2, 24);
    await editor.expectRemovalDismissed();
  });

  test("does not return after leaving Ocenomat and coming back", async ({ board }) => {
    const editor = await board.editCurrentSet();
    await editor.removeLastTask();
    const leave = await editor.requestClasses();
    await leave.confirm();
    await board.expectClassesRoute();
    await board.open();
    await editor.expectRemovalDismissed();
  });
});

test("cancelling pasted links leaves the round and task identities intact after a title edit", async ({
  board,
  workspace,
  lockerBackup,
}) => {
  const editor = await board.editCurrentSet();
  const original = parseBackup(lockerBackup).ocenomat.machines[0];
  await editor.pasteLinks(1, "example.org/a\r\nexample.org/b");
  await editor.expectPendingLinks("example.org/a\nexample.org/b");
  await editor.expectUrl(1, original.tasks[0].url);
  await editor.cancelLeaving();
  await editor.cancelLinks();
  await editor.removeLastTaskAndUndo();
  await editor.expectUrlFocused(2);
  const title = "<b>Łąka & las</b>";
  await editor.draftTitle(1, title);
  await editor.submitDraft();
  await board.expectDoors({ opened: 1, closed: 1 });
  await board.reload();
  const reveal = await board.revealDoor(1, "keyboard");
  await reveal.expectTask(title, original.tasks[0].url);
  await reveal.dismissByEscape();
  await board.expectOpenedDoorFocused(1);
  const saved = parseBackup(await workspace.downloadBackup()).ocenomat.machines[0];
  expect(saved.tasks).toEqual([{ ...original.tasks[0], title }, original.tasks[1]]);
  expect(saved.round).toEqual(original.round);
});

test("link review rejects invalid or excess lines without replacing existing tasks", async ({
  board,
}) => {
  const editor = await board.editCurrentSet();
  const lines = Array.from({ length: 23 }, (_, i) => `example.org/${i}`);
  await editor.draftLinks(lines.join("\n"));
  await editor.addLinks();
  await editor.expectLinksRejected();
  await editor.expectTaskCount(2, 24);
  await editor.draftLinks("example.org/a\njavascript:bad");
  await editor.submitDraft();
  await editor.expectLinksRejected();
  await editor.expectTaskCount(2, 24);
  await editor.draftLinks(lines.slice(1).join("\n"));
  await editor.addLinks();
  await editor.expectUrlFocused(3);
  await editor.expectUrl(3, "https://example.org/1");
  await editor.expectUrl(24, "https://example.org/22");
  await editor.expectTaskCount(24, 24);
  await editor.expectFull();
  await editor.expectUrl(1, "https://example.org/dodawanie");
});

test.describe(() => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
  });

  test("the first set keeps reviewed links in order across phone and desktop layouts", async ({
    browserName,
    workspace,
    ocenomat,
    page,
  }) => {
    const empty = createBackup(parseBackup(lessonBackup()).workspace, {
      activeId: null,
      machines: [],
    });
    await workspace.open(JSON.stringify(empty));
    await ocenomat.openLibrary();
    const editor = await ocenomat.createFirstSet();
    await editor.expectTaskCount(0, 24);
    await editor.draftName("Lasy");
    await editor.draftTitle(1, "Drzewa");
    await editor.submitDraft();
    await editor.expectInvalidUrl(1);
    await editor.draftUrl(1, "example.org/las");
    await editor.pasteLinks(1, "example.org/buk\nexample.org/dab");
    await editor.pasteLinks(1, "example.org/klon\nexample.org/sosna");
    await editor.expectPendingLinks(
      "example.org/buk\nexample.org/dab\nexample.org/klon\nexample.org/sosna",
    );
    await editor.addLinks(browserName === "chromium" ? "touch" : "keyboard");
    await editor.expectUrlFocused(2);
    for (const width of [550, 551, 919, 920]) {
      await page.setViewportSize({ width, height: 844 });
      await editor.expectUrlFocused(2);
      await editor.expectTaskCount(5, 24);
    }
    await editor.submitDraft();
    await ocenomat.expectDoors({ opened: 0, closed: 5 });
    await ocenomat.reload();
    const saved = await ocenomat.editCurrentSet();
    await saved.expectUrl(1, "https://example.org/las");
    await saved.expectUrl(2, "https://example.org/buk");
    await saved.expectUrl(5, "https://example.org/sosna");
  });
});
