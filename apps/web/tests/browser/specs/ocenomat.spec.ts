import { expect } from "@playwright/test";
import { lessonBackup, searchableLesson, twoSetBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/ocenomat-test.ts";

test("Ocenomat opens the assigned QR and saves opened doors", async ({ board }) => {
  await board.expectDoors({ opened: 1, closed: 1 });
  const reveal = await board.revealDoor(2, "keyboard");
  await reveal.expectTask("Dzielenie", "https://example.org/dzielenie");
  await reveal.dismissByEscape();
  await board.expectOpenedDoorFocused(2);
  await board.reload();
  await board.expectDoors({ opened: 2, closed: 0 });
});

test("validates Ocenomat draft fields and preserves edits when leaving is cancelled", async ({
  board,
}) => {
  const editor = await board.editCurrentSet();
  await editor.addTask();
  await editor.expectUrlFocused(3);
  await editor.draftUrl(3, "javascript:alert(1)");
  await editor.submitDraft();
  await editor.expectInvalidUrl(3);
  const url = "example.org/trzecie";
  await editor.draftUrl(3, url);
  await editor.cancelLeaving();
  await editor.expectUrl(3, url);
  await editor.removeLastTaskAndUndo();
  await editor.expectUrl(3, url);
  await editor.saveTaskChangesByKeyboard(3);
  await board.expectDoors({ opened: 0, closed: 3 });
});

test("cancelling Ocenomat Back keeps the draft; accepting leaves in one step", async ({
  workspace,
  classes,
  ocenomat,
}) => {
  await workspace.open(lessonBackup());
  await classes.open();
  await classes.expectClassVisible("7B · przykład");
  await ocenomat.open();
  const editor = await ocenomat.editCurrentSet();
  const original = "https://example.org/dodawanie";
  await editor.expectUrl(1, original);
  const firstDraft = "example.org/nowe-zadanie";
  await editor.draftUrl(1, firstDraft);
  await editor.expectUrlFocused(1);
  const back = await editor.requestHistoryBack();
  await back.trySaveByKeyboard();
  await back.expectOpen();
  await back.dismissByEscape();
  await ocenomat.expectRoute();
  await editor.expectUrlFocused(1);
  await editor.expectUrl(1, firstDraft);

  const discard = await editor.requestHistoryBack();
  await discard.confirm();
  await ocenomat.expectClassesRoute();
  await ocenomat.returnByHistoryForward();
  const reopened = await ocenomat.editCurrentSet();
  await reopened.expectUrl(1, original);
  const secondDraft = "example.org/inne-zadanie";
  await reopened.draftUrl(1, secondDraft);
  const link = await reopened.requestClasses();
  await link.dismissByEscape();
  await reopened.expectClassesLinkFocused();
  await reopened.expectUrl(1, secondDraft);
  const leave = await reopened.requestClasses();
  await leave.confirm();
  await ocenomat.expectClassesRoute();
});

test("the phone menu protects unsaved set changes before leaving for classes", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const editor = await board.editCurrentSet();
  const draft = "Ułamki i procenty";
  await editor.draftName(draft);
  const leave = await editor.requestClassesFromMenu();
  await leave.dismissByEscape();
  await editor.menu.expectClosedWithTriggerFocused();
  await board.expectRoute();
  await editor.expectName(draft);
  const discard = await editor.requestClassesFromMenu();
  await discard.confirm();
  await board.expectClassesRoute();
});

test("a new locker round clears opened doors only after confirmation", async ({ board, page }) => {
  await page.setViewportSize({ width: 699, height: 900 });
  await board.expectDoors({ opened: 1, closed: 1 });
  const first = await board.requestRoundByKeyboard();
  await first.expectCancelFocused();
  await page.setViewportSize({ width: 700, height: 900 });
  await first.dismissByEscape();
  await board.expectOptionsFocused();
  await board.expectDoors({ opened: 1, closed: 1 });
  const next = await board.requestRoundByKeyboard();
  await next.confirmByKeyboard();
  await board.expectDoors({ opened: 0, closed: 2 });
  await board.expectBoardTitleFocused();
  await board.reload();
  await board.expectDoors({ opened: 0, closed: 2 });
});

test("a locker opened in another tab updates without moving keyboard focus", async ({
  board,
  otherBoard,
}) => {
  await board.focusClosedDoor(2);
  await otherBoard.revealDoor(2);
  await board.expectDoors({ opened: 2, closed: 0 });
  await board.expectOpenedDoorFocused(2);
  await board.expectNoReloadPrompt();
});

test("a newer locker save waits for the current QR reveal to close", async ({
  board,
  otherBoard,
}) => {
  const reveal = await board.revealDoor(1);
  await otherBoard.revealDoor(2);
  await board.expectDoors({ opened: 1, closed: 1 });
  await reveal.expectTask("Dodawanie", "https://example.org/dodawanie");
  await reveal.dismissByEscape();
  await board.expectDoors({ opened: 2, closed: 0 });
  await board.expectOpenedDoorFocused(1);
});

test.describe(() => {
  test.use({ lockerBackup: twoSetBackup() });

  test("two tabs keep their own set selection and can save different sets", async ({
    board,
    otherBoard,
  }) => {
    await otherBoard.selectSet("Geometria");
    await board.expectSelectedSet("Ułamki");
    await otherBoard.expectSelectedSet("Geometria");
    const fractions = await board.editCurrentSet();
    await fractions.draftName("Nowe ułamki");
    const geometry = await otherBoard.editCurrentSet();
    await geometry.draftName("Nowa geometria");
    await fractions.submitDraft();
    await board.expectSelectedSet("Nowe ułamki");
    await geometry.submitDraft();
    await otherBoard.expectSelectedSet("Nowa geometria");
    await otherBoard.reload();
    await otherBoard.expectSelectedSet("Nowa geometria");
    await otherBoard.expectEditableSet("Nowe ułamki");
  });
});

test("a conflicting set stays editable and can load the newer version in the form", async ({
  board,
  otherBoard,
}) => {
  const draft = await otherBoard.editCurrentSet();
  await draft.draftName("Roboczy zestaw");
  const editor = await board.editCurrentSet();
  await editor.draftName("Zapisany zestaw");
  await editor.submitDraft();
  await board.expectSelectedSet("Zapisany zestaw");
  await draft.submitDraft();
  await draft.expectConflict();
  await otherBoard.expectNoReloadPrompt();
  await draft.draftName("Roboczy zestaw 2");
  await draft.trySavingNameByKeyboard();
  await draft.expectConflict();
  await otherBoard.expectNoReloadPrompt();
  await draft.cancelReload();
  await draft.expectName("Roboczy zestaw 2");
  await draft.discardAndReload();
  await draft.expectName("Zapisany zestaw");
  await otherBoard.expectNoReloadPrompt();
  await draft.draftName("Poprawiony zestaw");
  await draft.submitDraft();
  await otherBoard.expectSelectedSet("Poprawiony zestaw");
});

test.describe(() => {
  test.use({ missNotifications: true });

  test("editing from an older board opens the latest set even if the notification was missed", async ({
    board,
    otherBoard,
  }) => {
    const editor = await board.editCurrentSet();
    const link = "https://example.org/nowe-zadanie";
    await editor.draftUrl(1, link);
    await editor.saveTaskChanges();
    await board.expectDoors({ opened: 0, closed: 2 });
    await otherBoard.expectDoors({ opened: 1, closed: 1 });
    const latest = await otherBoard.editCurrentSet();
    await latest.expectUrl(1, link);
  });
});

test("an idle board picks up a new round without asking to reload", async ({
  board,
  otherBoard,
}) => {
  await otherBoard.focusClosedDoor(2);
  await board.startNewRound();
  await otherBoard.expectDoors({ opened: 0, closed: 2 });
  await otherBoard.expectNoReloadPrompt();
  await otherBoard.expectBoardTitleFocused();
});

test("returning from the set editor picks up a newer round automatically", async ({
  board,
  otherBoard,
}) => {
  const editor = await otherBoard.editCurrentSet();
  await board.startNewRound();
  await board.expectDoors({ opened: 0, closed: 2 });
  await editor.returnToBoard();
  await otherBoard.expectDoors({ opened: 0, closed: 2 });
  await otherBoard.expectNoReloadPrompt();
});

test("locker turns keep each class draft across mode changes and save only the selected class", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      state.classes[0].students = [
        { id: "ala", name: "Ala" },
        { id: "ola", name: "Ola" },
      ];
      state.classes.push({ id: "second", name: "6B", students: [{ id: "emil", name: "Emil" }] });
    }),
  );
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  const { attendance } = settings;
  await settings.selectClass("demo");
  await attendance.markAbsent("Ala");
  await attendance.openGuestInput();
  await attendance.enterGuest("Jan");
  await attendance.draftGuest("Iga");
  await settings.selectMode("queue");
  await settings.selectClass("second");
  await attendance.expectVisiblePupils(1);
  await attendance.expectPresence("Emil", true);
  await attendance.expectPendingGuest("");
  await settings.selectMode("single");
  await settings.selectClass("demo");
  await attendance.expectPresence("Ala", false);
  await attendance.expectPresence("Jan", true);
  await attendance.expectPendingGuest("Iga");
  await settings.selectClass("second");
  await attendance.save();

  await ocenomat.reload();
  const saved = await ocenomat.openTurnSettings();
  await saved.attendance.expectVisiblePupils(1);
  await saved.attendance.expectPresence("Emil", true);
  await saved.attendance.expectPendingGuest("");
});

test("locker turns draw only the filtered pupil and the guest added with Enter after reload", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(searchableLesson());
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectLosik("initial");
  const { attendance } = settings;
  await attendance.toggleMatches();
  await attendance.search("Ada");
  await attendance.toggleMatches();
  await attendance.openGuestInput();
  await attendance.enterGuest("Jan");
  await attendance.expectGuestAdded("Jan");
  await attendance.expectPresence("Mila", false);
  await attendance.save();

  await ocenomat.reload();
  const first = await ocenomat.drawPerson();
  const second = await ocenomat.drawPerson();
  expect([first, second].sort()).toEqual(["Ada", "Jan"]);
});

test("locker turns allow switching away from a class with duplicate pupil IDs", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      state.classes[0].students = [{ id: "emil", name: "Emil" }];
      state.classes.push({
        id: "legacy",
        name: "6B",
        students: [
          { id: "same", name: "Ala" },
          { id: "same", name: "Ola" },
        ],
      });
    }),
  );
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectClass("legacy");
  await settings.expectAmbiguousRoster();
  await settings.selectClass("demo");
  await settings.attendance.expectPresence("Emil", true);
  await settings.attendance.save();
});

test("locker turns keep keyboard focus as queue actions change and render pupil names as text", async ({
  workspace,
  ocenomat,
}) => {
  const pupil = "<b>Ala</b>";
  await workspace.open(
    lessonBackup((state) => {
      state.classes[0].students = [
        { id: "pupil", name: pupil },
        { id: "absent", name: "Bartek" },
      ];
    }),
  );
  await ocenomat.open();
  const turns = await ocenomat.configureQueue("demo", "Bartek");
  await turns.drawByKeyboard();
  await turns.expectLastPupil(pupil);
  await turns.finishByKeyboard();
  await turns.expectFinished();
});

test("a locker opening keeps the pupil queue until its set is deleted", async ({
  board,
  classes,
}) => {
  const turns = await board.configureQueue("demo");
  await turns.drawQueue();
  const queue = await turns.inspectQueue(22);
  const reveal = await board.revealDoor(2);
  await reveal.close();
  await board.reload();
  expect(await turns.inspectQueue(22)).toEqual(queue);

  const editor = await board.editSavedSet("Ułamki");
  const deletion = await editor.requestDeletion();
  await deletion.dismissByEscape();
  await editor.expectDeleteFocused();
  const confirmed = await editor.requestDeletion();
  await confirmed.confirm();
  await board.expectDeletionNotice();
  await board.reload();
  await board.expectEmptyLibrary();
  await classes.open();
  await classes.expectClassVisible("7B · przykład");
});

test("a changed class keeps the saved queue until the teacher refreshes the roster", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      const ada = { id: "a", name: "Ada" };
      const ola = { id: "o", name: "Ola" };
      const guest = { id: "g", name: "Jan", temporary: true };
      state.classes[0].students = [{ id: "n", name: "Mira" }, ola, { id: "a", name: "Adela" }];
      state.lockerSessions = {
        fractions: {
          ...state.picker,
          roundId: "opened",
          rosterKey: "class:demo",
          rosterLabel: state.classes[0].name,
          mode: "queue",
          roster: [ada, ola],
          guests: [guest],
          students: [ada, guest],
          queue: [guest.id, ada.id],
        },
      };
    }),
  );
  await ocenomat.open();
  const saved = await ocenomat.openTurnSettings();
  await saved.attendance.expectPresence("Ada", true);
  await saved.attendance.save();
  await ocenomat.reload();
  expect(await ocenomat.turns.inspectQueue(2)).toEqual(["Jan", "Ada"]);
  const settings = await ocenomat.openTurnSettings();
  await settings.refreshClass("demo");
  await settings.attendance.expectPresence("Adela", true);
  await settings.attendance.expectPresence("Ola", false);
  await settings.attendance.expectPresence("Mira", true);
  await settings.expectNoResetWarning();
  await settings.attendance.save();
  await ocenomat.reload();
  expect(await ocenomat.turns.inspectQueue(3)).toEqual(["Jan", "Adela", "Mira"]);
});
