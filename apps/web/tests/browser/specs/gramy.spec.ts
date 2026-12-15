import { gameBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("decreasing an empty court field uses the last valid count and updates the plan", async ({
  workspace,
  gramy,
}) => {
  await workspace.open(gameBackup(["Sowy", "Lisy", "Wilki", "Rysie"]));
  await gramy.open();
  await gramy.setCourtCount(3);
  await gramy.expectPlannedMinutes(14);
  await gramy.decreaseCourtCountAfterClearing();
  await gramy.expectCourtCount(2);
  await gramy.expectPlannedMinutes(14);
  await gramy.decreaseCourtCount();
  await gramy.expectCourtCount(1);
  await gramy.decreaseCourtCount();
  await gramy.expectCourtCount(1);
  await gramy.expectPlannedMinutes(29);
});

test("keeps score controls focused at expiry and saves the corrected score", async ({
  page,
  workspace,
  gramy,
}) => {
  await page.clock.install();
  await workspace.open(gameBackup(["Sowy", "Lisy", "Wilki"]));
  await gramy.open();
  const court = await gramy.startGame();
  await court.openMatchPicker();
  await court.expectMatchFocused();
  await court.cancelMatchByKeyboard();
  await court.expectPickerFocused();
  await court.confirmCurrentMatch();
  await court.expectPickerFocused();
  await court.startClock();
  const launcher = await workspace.returnToLauncher();
  await launcher.expectGame("live");
  await launcher.launch("gramy");
  await court.expectClockRunning();
  await gramy.pauseByKeyboard();
  await gramy.expectPaused();
  await workspace.returnToLauncher();
  await launcher.expectGame("paused");
  await launcher.launch("gramy");
  await gramy.expectPaused();
  await gramy.resumeByKeyboard();
  await court.expectClockRunning();
  await court.scoreHomePointByKeyboard();
  await court.expectHomePointFocused();
  await court.expectHomeScore(1);
  await page.clock.fastForward(5 * 60_000);
  await court.expectExpired();
  await court.expectHomePointFocused();

  const plan = await gramy.openPlan();
  await court.finishMatch();
  await plan.expectOpen();
  await plan.submitHomeCorrection("10000000000000000");
  await plan.expectCorrectionFocused();
  await plan.replaceHomeScoreByKeyboard("4");
  await plan.expectCorrectButtonFocused();
  await plan.expectFirstResult(4, 0);
  await workspace.reload();
  await plan.open();
  await plan.expectFirstResult(4, 0);
});

test("Gramy follows a live score and the follower can save the next point", async ({
  workspace,
  gramy,
  otherGramy,
}) => {
  await workspace.open(gameBackup(["Sowy", "Lisy", "Wilki"]));
  await gramy.open();
  await otherGramy.open();
  const court = await gramy.startGame();
  const follower = otherGramy.followFirstCourt();
  await follower.focusHomePoint();
  await court.scoreHomePoint();
  await follower.expectHomeScore(1);
  await follower.expectHomePointFocused();
  await follower.scoreHomePointByKeyboard();
  await court.expectHomeScore(2);
});

test("removing an empty team keeps pending fields on the surviving teams", async ({ gramy }) => {
  await gramy.open();
  const editor = await gramy.editTeams();
  await editor.draftNewTeam("Niebiescy");
  const guestTeam = await editor.draftGuest(1, "Ada");
  await editor.removeEmptyTeam(0);
  await editor.expectCount(2);
  await editor.expectDraftName(1, "Niebiescy");
  await editor.expectDraftGuest(0, "Ada");
  await editor.save();
  const saved = await gramy.editTeams();
  await saved.expectName(1, "Niebiescy");
  await saved.expectName(0, guestTeam);
  await saved.expectGuest(0, "Ada");
  await saved.dragOnlyMemberTo(1);
  await saved.expectMembers([[], ["Ada"]]);
  await saved.discardChanges();
  const reopened = await gramy.editTeams();
  await reopened.expectMembers([["Ada"], []]);
});

test("a conflicting team editor preserves its draft and reopens with saved teams", async ({
  workspace,
  gramy,
  otherGramy,
}) => {
  await workspace.open(gameBackup(["Sowy", "Lisy"]));
  await gramy.open();
  await otherGramy.open();
  const other = await otherGramy.editTeams();
  await other.draftNewTeam("Robocza drużyna");
  const editor = await gramy.editTeams();
  await editor.draftNewTeam("Nowe Sowy");
  await editor.save();
  await other.submitDraft();
  await other.expectSaveConflict();
  await other.expectDraftName(2, "Robocza drużyna");
  await other.discardAndReload();
  await other.expectName(2, "Nowe Sowy");
  await other.expectSaveEnabled();
});
