import { expect } from "@playwright/test";
import { createBackup, parseBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/ocenomat-test.ts";

test("a different Losik lesson cannot silently replace a saved locker queue", async ({
  workspace,
  ocenomat,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      const students = [
        { id: "guest-a", name: "Zbyszek" },
        { id: "guest-b", name: "Zenon" },
      ];
      state.lockerSessions = {
        fractions: {
          ...state.picker,
          roundId: "opened",
          rosterKey: "losik:old",
          rosterLabel: "Losik A",
          roster: students,
          students,
          mode: "queue",
          queue: ["guest-b"],
          served: ["guest-a"],
        },
      };
    }),
  );
  await ocenomat.open();
  await ocenomat.expectAttendance(2, 2);
  expect(await ocenomat.turns.inspectQueue(1)).toEqual(["Zenon"]);
  const settings = await ocenomat.openTurnSettings();
  await settings.expectSelectedLosik("old");
  await settings.attendance.expectPresence("Zenon", true);
  await settings.selectLosik("initial");
  await settings.expectResetWarning();
  await settings.attendance.expectVisiblePupils(22);
  await settings.expectPresentCount(22);
  await settings.attendance.save();
  await ocenomat.turns.expectReadyToDraw();
  await ocenomat.reload();
  await ocenomat.expectAttendance(22, 22);
  await ocenomat.turns.expectReadyToDraw();
  await ocenomat.expectDoors({ opened: 1, closed: 1 });
});

test("a legacy Losik selection counts absent guests without adopting the active lesson", async ({
  workspace,
  ocenomat,
}) => {
  const pupil = { id: "old", name: "Lena" };
  const guest = { id: "guest", name: "Ada", temporary: true };
  const absent = { id: "absent", name: "Ola", temporary: true };
  await workspace.open(
    lessonBackup((state) => {
      state.lockerSessions = {
        fractions: {
          ...state.picker,
          roundId: "opened",
          rosterKey: "losik",
          students: [pupil, guest],
          guests: [guest, absent],
          mode: "queue",
          queue: [guest.id],
          served: [pupil.id],
        },
      };
    }),
  );
  await ocenomat.open();
  await ocenomat.expectAttendance(2, 3);
  const settings = await ocenomat.openTurnSettings();
  await settings.attendance.expectPresence("Ola", false);
  await settings.attendance.save();
  await ocenomat.reload();
  await ocenomat.expectAttendance(2, 3);
  expect(await ocenomat.turns.inspectQueue(1)).toEqual(["Ada"]);
  const saved = parseBackup(await workspace.downloadBackup()).workspace.lockerSessions?.fractions;
  expect(saved?.rosterKey).toBe("losik");
});

test("finishing the last locker keeps the queue until the next round is confirmed", async ({
  board,
}) => {
  const turns = await board.configureQueue("demo", "Ala");
  await board.expectAttendance(21, 22);
  await turns.drawByKeyboard();
  const initial = await turns.inspectQueue(21);
  await turns.deferByKeyboard();
  await board.expectNoNextRound();
  const reveal = await board.revealDoor(2, "keyboard");
  await reveal.dismissByEscape();
  await board.expectOpenedDoorFocused(2);
  const first = await board.requestNextRound();
  await first.expectCancelFocused();
  await first.dismissByEscape();
  await board.expectNextRoundFocused();
  await board.expectDoors({ opened: 2, closed: 0 });
  expect(await turns.inspectQueue(21)).toEqual([...initial.slice(1), initial[0]]);
  const next = await board.requestNextRound();
  await next.confirmByKeyboard();
  await board.expectBoardTitleFocused();
  await board.expectDoors({ opened: 0, closed: 2 });
  await board.expectNoNextRound();
  await board.reload();
  await board.expectAttendance(21, 22);
  await turns.expectReadyToDraw();
});

test.describe(() => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
  });
  test("the last door of a full board keeps its QR and focus through resize and reload", async ({
    workspace,
    ocenomat,
    browserName,
    page,
  }) => {
    const backup = parseBackup(lessonBackup());
    const set = backup.ocenomat.machines[0];
    set.tasks = Array.from({ length: 24 }, (_, i) => ({
      id: `task-${i}`,
      title: `Łąka ${i + 1}`,
      url: `https://example.org/${i + 1}`,
    }));
    set.round = {
      number: 1,
      boxes: set.tasks.map((task, i) => ({ id: `door-${i}`, taskId: task.id, opened: i < 2 })),
    };
    await workspace.open(JSON.stringify(createBackup(backup.workspace, backup.ocenomat)));
    await ocenomat.open();
    await ocenomat.showBoardOnPhone();
    const reveal = await ocenomat.revealDoor(24, browserName === "chromium" ? "touch" : "keyboard");
    await reveal.expectTask("Łąka 24", "https://example.org/24");
    await reveal.close();
    await ocenomat.expectOpenedDoorFocused(24);
    await workspace.exitBoard();
    await ocenomat.reload();
    await ocenomat.expectDoors({ opened: 3, closed: 21 });
    const again = await ocenomat.revealDoor(24, "keyboard");
    await again.expectTask("Łąka 24", "https://example.org/24");
    await page.setViewportSize({ width: 551, height: 844 });
    await again.dismissByEscape();
    await ocenomat.expectOpenedDoorFocused(24);
  });
});
