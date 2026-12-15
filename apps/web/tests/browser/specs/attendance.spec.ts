import { oneOffBackup, searchableLesson } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("search closes without a prompt but discarding a pending guest requires confirmation", async ({
  workspace,
  losik,
}) => {
  await workspace.open(searchableLesson());
  await losik.open();
  const dialog = await losik.chooser.openAttendance();
  await dialog.search("Mi");
  await dialog.cancel();
  await losik.chooser.expectAttendanceFocused();

  const draft = await losik.chooser.openAttendance();
  await draft.draftGuest("Ula");
  await draft.discardPendingGuest();
  await losik.chooser.expectAttendanceFocused();
});

test("Losik saves filtered bulk changes without changing hidden pupils", async ({
  workspace,
  losik,
}) => {
  await workspace.open(searchableLesson());
  await losik.open();
  const attendance = await losik.chooser.openAttendance();
  await attendance.markAbsent("Ada");
  await attendance.search("Mi");
  await attendance.expectVisiblePupils(2);
  await attendance.toggleMatches();
  await attendance.save();

  await workspace.reload();
  const saved = await losik.chooser.openAttendance();
  await saved.expectPresence("Ada", false);
  await saved.expectPresence("Borys", true);
  await saved.expectPresence("Mila", false);
  await saved.expectPresence("Mirek", false);
});

test("Składy keeps guests added by Enter and by Save after correcting an invalid name", async ({
  workspace,
  sklady,
  page,
}) => {
  await workspace.open(oneOffBackup());
  await sklady.open();
  const attendance = await sklady.chooser.openAttendance();
  await page.setViewportSize({ width: 320, height: 320 });
  const invalid = `Jan\n${"A".repeat(81)}`;
  await attendance.openGuestInput();
  await attendance.enterGuest(invalid);
  await attendance.expectRejectedGuest(invalid);
  await attendance.submitInvalidBatch();
  await attendance.expectRejectedGuest(invalid);
  await attendance.expectVisiblePupils(6);
  await attendance.enterGuest("Ela");
  await attendance.expectGuestAdded("Ela");
  await attendance.save();

  const next = await sklady.chooser.openAttendance();
  await next.draftGuest("Iga");
  await next.save();
  await workspace.reload();
  const saved = await sklady.chooser.openAttendance();
  await saved.expectPresence("Ela", true);
  await saved.expectPresence("Iga", true);
  await saved.expectPresence("Gość", false);
});
