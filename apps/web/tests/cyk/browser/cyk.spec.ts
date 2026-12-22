import { expect } from "@playwright/test";
import { freshSavedRecords } from "../../support/browser/native-backup.ts";
import { failNextWrite } from "../../support/browser/write-failure.ts";
import { CykPage } from "./cyk-page.ts";
import { test } from "./cyk-test.ts";

test("Cyk keeps a draft separate from a newer countdown in another tab", async ({
  cyk,
  page,
  context,
}) => {
  const settings = await cyk.open();
  await settings.setDuration("work", 4, 9);
  const tab = await context.newPage();
  try {
    const other = new CykPage(tab);
    const remote = await other.open();
    await remote.selectPreset(30);
    await page.bringToFront();
    await cyk.expectReading("00:30");
    await settings.expectWorkMinutes(4);
    await settings.expectWorkSeconds(9);
    await settings.expectSaveConflict();
    await settings.discardDraftWithPreset(30);
    await settings.expectWorkMinutes(0);
    await settings.expectWorkSeconds(30);
    await settings.setDuration("work", 1, 7);
    await settings.apply();
    await other.expectReading("01:07");
    await remote.expectWorkSeconds(7);
  } finally {
    await tab.close();
  }
});

test("Cyk keeps idle settings for retry when a write fails", async ({ cyk, page, workspace }) => {
  const settings = await cyk.open();
  await settings.setDuration("work", 2, 8);
  await failNextWrite(page);
  await settings.apply();
  await settings.expectSaveError();
  await cyk.expectReading("05:00");
  await settings.expectWorkMinutes(2);
  await settings.expectWorkSeconds(8);
  await settings.apply();
  await cyk.expectReading("02:08");
  await workspace.reload();
  await cyk.expectReading("02:08");
});

test("a newer Cyk edit uses the saved mode and reset survives a phase change", async ({
  cyk,
  timerClock,
  workspace,
}) => {
  const settings = await cyk.open();
  await settings.editWhileSwitchingToIntervals(1);
  await cyk.start();
  await cyk.expectReading("01:00");
  const reset = await cyk.requestReset();
  await timerClock.advance(61_000);
  await cyk.expectRest(1, 3);
  await reset.confirm();
  await cyk.expectReady();
  await cyk.expectReading("01:00");
  await settings.clearRoundsWhileSwitchingToSingle();
  await workspace.returnToLauncher();
});

test("a stale Cyk reset confirmation keeps the newer running timer", async ({
  context,
  cyk,
  page,
  timerClock,
}) => {
  await cyk.open();
  await cyk.start();
  const stale = await cyk.requestReset();
  const otherPage = await context.newPage();
  try {
    const other = new CykPage(otherPage);
    const settings = await other.open();
    await other.expectRunning();
    await settings.setDuration("work", 7, 5);
    await (await other.requestApply()).confirm();
    await other.start();
    const timer = (await freshSavedRecords(otherPage))("timer")[0]!.value;
    expect(timer.status).toBe("running");
    expect(timer.settings.workMs).toBe(425_000);
    await page.bringToFront();
    await timerClock.advance(1_000);
    await cyk.expectReading("07:04");
    await stale.submitDraft();
    await stale.expectSaveError();
    await cyk.expectRunning();
    expect((await freshSavedRecords(page))("timer")[0]!.value).toEqual(timer);
    await stale.cancel();
    await timerClock.advance(1_000);
    await cyk.expectReading("07:03");
    await other.expectReading("07:03");
  } finally {
    await otherPage.close();
  }
});

test("Cyk follows running clocks and keeps pending settings through confirmation", async ({
  cyk,
  timerClock,
}) => {
  const settings = await cyk.open();
  await settings.selectPreset(30);
  await cyk.start();
  await settings.draftWorkSeconds(5);
  await timerClock.advance(2_000);
  await cyk.expectReading("00:28");
  await settings.expectWorkSeconds(5);
  await cyk.pause();
  await cyk.expectPaused();
  const cancelled = await cyk.requestApply();
  await cancelled.dismissByEscape();
  await settings.expectWorkSeconds(5);
  await cyk.expectReading("00:28");
  const confirmed = await cyk.requestApply();
  await confirmed.confirm();
  await cyk.expectReady();
  await cyk.expectReading("00:05");
});

test("keeps pending Cyk fields across expiry and offers the same reset action in confirmation", async ({
  cyk,
  timerClock,
}) => {
  const settings = await cyk.open();
  await settings.selectIntervals();
  await settings.setDuration("work", 0, 2);
  await cyk.start();
  await settings.draftRounds(5);
  await cyk.expectRunning();
  await timerClock.advance(2_200);
  await cyk.expectRest(1, 3);
  await settings.expectRounds(5);
  await settings.expectRoundsFocused();
  const reset = await cyk.requestReset();
  await reset.dismissByEscape();
  await cyk.expectResetFocused();
  await settings.expectRounds(5);
  const confirmedReset = await cyk.requestReset();
  await confirmedReset.confirm();
  await cyk.expectReady();
  await cyk.expectReading("00:02");
  await settings.expectRounds(3);
  await cyk.expectResetFocused();
});

test("Cyk asks before discarding settings through links or browser history", async ({ cyk }) => {
  const settings = await cyk.openFromLauncher();
  await settings.draftWorkSeconds(5);
  const home = await cyk.requestHome();
  await home.dismissByEscape();
  await cyk.expectHomeLinkFocused();
  await settings.expectWorkSeconds(5);
  await cyk.expectTimerRoute();
  const back = await cyk.requestBack();
  await back.cancel();
  await cyk.expectTimerRoute();
  await settings.expectWorkSeconds(5);
  const leave = await cyk.requestHome();
  await leave.confirm();
  await cyk.returnFromLauncher();
  await settings.expectWorkSeconds(0);
});

test("pausing Cyk at expiry finishes a countdown or pauses the next interval", async ({
  cyk,
  timerClock,
}) => {
  const settings = await cyk.open();
  await settings.setDuration("work", 0, 2);
  await cyk.start();
  await timerClock.setElapsed(2_000);
  await cyk.pause();
  await cyk.expectFinished();
  await settings.selectIntervals();
  await settings.setDuration("rest", 0, 3);
  await cyk.start();
  await settings.draftRounds(5);
  await cyk.expectRunning();
  await timerClock.setElapsed(4_001);
  await cyk.pause();
  await cyk.expectRest(1, 3);
  await settings.expectRounds(5);
  await timerClock.advance(5_000);
  await cyk.expectReading("00:03");
});

test("Cyk advances while Gramy is open and keeps its phase", async ({
  cyk,
  gramy,
  workspace,
  timerClock,
}) => {
  const settings = await cyk.open();
  await settings.selectIntervals();
  await settings.setDuration("work", 0, 2);
  await settings.setDuration("rest", 0, 9);
  await cyk.start();
  await gramy.open();
  await gramy.expectSetupVisible();
  await timerClock.advance(2_200);
  await cyk.open();
  await cyk.expectRest(1, 3);
  await cyk.expectReading("00:09");
  const launcher = await workspace.returnToLauncher();
  await launcher.expectCountdown("0:09");
  await launcher.focusTimer();
  await timerClock.advance(2_500);
  await launcher.expectCountdown("0:07");
  await launcher.expectTimerFocused();
  await launcher.launch("cyk");
  await cyk.pause();
  await settings.draftWorkSeconds(3);
  const restart = await cyk.requestResume();
  await restart.dismissByEscape();
  await cyk.expectResumeFocused();
  await settings.expectWorkSeconds(3);
  const confirmedRestart = await cyk.requestResume();
  await confirmedRestart.confirm();
  await cyk.expectRunning();
  await cyk.expectReading("00:03");
  await workspace.returnToLauncher();
  await launcher.focusTimer();
  await timerClock.advance(3_000);
  await launcher.expectCountdown("0:09");
  await timerClock.advance(60_000);
  await launcher.expectIdleTimer();
  await launcher.expectTimerFocused();
  await launcher.launch("cyk");
  await cyk.expectFinished();
});

test.describe("Cyk settings sheet", () => {
  test.use({ viewport: { width: 699, height: 900 } });

  test("keeps the focused field and draft across the panel breakpoint", async ({ cyk, page }) => {
    const settings = await cyk.open();
    await cyk.expectSheetClosed();
    await cyk.openSheet();
    await settings.setDuration("work", 4, 2);
    await page.setViewportSize({ width: 700, height: 900 });
    await cyk.expectSettingsPanel();
    await settings.expectWorkSecondsFocused();
    await settings.expectWorkMinutes(4);
    await settings.expectWorkSeconds(2);
    await settings.draftWorkSeconds(7);
    await page.setViewportSize({ width: 699, height: 900 });
    await cyk.expectSheetOpen();
    await settings.expectWorkSecondsFocused();
    await settings.expectWorkMinutes(4);
    await settings.expectWorkSeconds(7);
    await cyk.dismissSheetByEscape();
    await cyk.expectPending("04:07");
    await cyk.openSheet();
    await settings.apply();
    await cyk.expectSheetClosed();
    await cyk.expectNoDurationPreview();
    await cyk.expectReading("04:07");
    await cyk.expectSheetTriggerFocused();
    await page.setViewportSize({ width: 700, height: 900 });
    await cyk.expectSettingsPanel();
    await settings.expectModeFocused("single");
  });

  test("an incomplete draft stays recoverable on the board and after leaving it", async ({
    cyk,
    workspace,
  }) => {
    const settings = await cyk.open();
    await cyk.openSheet();
    await settings.setDuration("work", 4, 5);
    await settings.clearWorkSeconds();
    await cyk.closeSheet();
    await cyk.expectNoDurationPreview();
    await workspace.toolMenu("cyk").enterBoard();
    await cyk.attemptStartOnBoard();
    await workspace.exitBoard();
    await cyk.startWithMissingSeconds();
    await settings.expectWorkMinutes(4);
  });

  test("the phone draft survives canceled restart, canceled navigation and expiry", async ({
    cyk,
    timerClock,
  }) => {
    const settings = await cyk.openFromLauncher();
    await cyk.selectPreset(30, "sheet");
    await cyk.start();
    await cyk.openSheet();
    await settings.draftWorkSeconds(5);
    const restart = await cyk.requestApply();
    await restart.cancel();
    await cyk.expectSheetTriggerFocused();
    await cyk.expectPending("00:05");
    const leave = await cyk.requestBack();
    await leave.cancel();
    await cyk.expectPending("00:05");
    await cyk.openSheet();
    await settings.draftWorkSeconds(8);
    await timerClock.advance(31_000);
    await cyk.expectFinished();
    await settings.expectWorkSecondsFocused();
    await settings.expectWorkSeconds(8);
  });

  test("Start reopens invalid interval settings instead of starting the saved timer", async ({
    cyk,
  }) => {
    const settings = await cyk.open();
    await cyk.openSheet();
    await settings.expectMode("single");
    await settings.selectIntervals();
    await cyk.expectSheetOpen();
    await settings.setDuration("rest", 0, 0);
    await cyk.closeSheet();
    await cyk.startWithInvalidSettings();
    await settings.expectMode("interval");
    await settings.setDuration("rest", 0, 5);
    await settings.apply();
    await cyk.expectSheetClosed();
    await cyk.expectReady();
  });
});

test("reselecting a phone preset replaces an idle extension and unapplied fields", async ({
  page,
  cyk,
  timerClock,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const settings = await cyk.open();
  await cyk.selectPreset(60, "sheet");
  await cyk.expectReading("01:00");
  for (let i = 0; i < 6; i++) await cyk.addTenSeconds();
  await cyk.expectReading("02:00");
  await cyk.selectPreset(60, "sheet");
  await cyk.expectReading("01:00");
  await cyk.openSheet();
  await settings.setDuration("work", 8, 9);
  await settings.selectPreset(60);
  await cyk.expectSheetClosed();
  await cyk.openSheet();
  await settings.expectWorkMinutes(1);
  await settings.expectWorkSeconds(0);
  await cyk.closeSheet();
  await cyk.start();
  await cyk.expectReading("01:00");
  await timerClock.advance(1_000);
  await cyk.expectReading("00:59");
});
