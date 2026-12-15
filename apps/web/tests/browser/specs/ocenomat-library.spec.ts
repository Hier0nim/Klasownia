import { createBackup, parseBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/ocenomat-test.ts";

/** One partially opened set, one without tasks and the rest ready to play. */
function libraryBackup(size: 5 | 6, startEmpty = false) {
  const { workspace, ocenomat } = parseBackup(lessonBackup());
  const [sample] = ocenomat.machines;
  const names = [
    "Geometria",
    "Łąki i lasy",
    "Procenty",
    "Równania",
    "Liczby rzeczywiste i wyrażenia algebraiczne",
  ];
  for (const name of names.slice(0, size - 1)) {
    const set = structuredClone(sample);
    set.id = `library-${ocenomat.machines.length}`;
    set.name = name;
    if (name === "Procenty") {
      set.tasks = [];
      set.round = null;
      if (startEmpty) ocenomat.activeId = set.id;
    } else if (set.round) {
      for (const box of set.round.boxes) box.opened = false;
    }
    ocenomat.machines.push(set);
  }
  return JSON.stringify(createBackup(workspace, ocenomat));
}

test("five sets need no search and cancelling returns focus to the board switcher", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(libraryBackup(5));
  await ocenomat.open();
  const picker = await ocenomat.browseSets("keyboard");
  await picker.expectRows(5);
  await picker.expectNoSearch();
  await picker.dismissByKeyboard();
  await ocenomat.expectSwitcherFocused();
});

test("the standalone library searches six sets and opens the saved round by keyboard", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(libraryBackup(6, true));
  const library = await ocenomat.openLibrary();
  await library.search("  UŁAM  ");
  await library.expectRows(1);
  await library.open("Ułamki", "keyboard");
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
});

test.describe(() => {
  test.use({
    lockerBackup: libraryBackup(6),
    viewport: { width: 390, height: 844 },
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
  });

  test("immediate reopen clears the filter and keeps the current set", async ({ board }) => {
    const picker = await board.browseSets("keyboard");
    await picker.search("geo");
    await picker.expectRows(1);
    await board.reopenSetsFromBackdrop();
    await picker.expectRows(6);
    await picker.expectCurrent("Ułamki");
    await picker.expectTasks("Ułamki", 2, 1);
  });

  test("phone search and editing another set leave the selected round intact", async ({
    board,
    browserName,
  }) => {
    const input = browserName === "chromium" ? "touch" : "keyboard";
    const picker = await board.browseSets(input);
    await picker.expectCurrent("Ułamki");
    await picker.expectTasks("Ułamki", 2, 1);
    await picker.expectTasks("Geometria", 2);
    await picker.search("brak");
    await picker.expectNoMatches();
    await picker.search("ŁĄKI   i");
    await picker.expectRows(1);
    const editor = await picker.edit("Łąki i lasy");
    await editor.expectName("Łąki i lasy");
    await editor.returnToBoard();
    await board.expectSelectedSet("Ułamki");
    await board.expectDoors({ opened: 1, closed: 1 });
    const reopened = await board.browseSets(input);
    await reopened.expectRows(6);
    await reopened.search("geo");
    await reopened.open("Geometria", input);
    await board.expectSelectedSet("Geometria");
    await board.expectDoors({ opened: 0, closed: 2 });
    await board.selectSet("Ułamki");
    await board.expectSelectedSet("Ułamki");
    await board.reload();
    await board.expectDoors({ opened: 1, closed: 1 });
  });
});
