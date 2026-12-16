import { test } from "../fixtures/cyk-test.ts";

test("Cyk follows running clocks but keeps unapplied settings until they are discarded", async ({
  cyk,
  otherCyk,
  timerClock,
}) => {
  await cyk.open();
  const draft = await otherCyk.open();
  await cyk.startPreset(30);
  await otherCyk.expectRunning();
  await draft.draftWorkSeconds(5);
  await timerClock.advance(2_000);
  await cyk.pause();
  await cyk.expectPaused();
  // The save notice rechecks storage on the animation frame after the dialog closes.
  await timerClock.resume();
  await otherCyk.expectNewerSave();
  await draft.expectWorkSeconds(5);
  await otherCyk.discardAndReload();
  await draft.expectWorkSeconds(30);
  await otherCyk.expectPaused();
  await otherCyk.addTenSeconds();
  await otherCyk.expectReading("00:38");
  await cyk.expectReading("00:38");
});

test("two tabs reaching the same timer deadline do not create an unsaved draft", async ({
  cyk,
  otherCyk,
  timerClock,
}) => {
  await cyk.open();
  await otherCyk.open();
  await cyk.startPreset(30);
  await otherCyk.expectRunning();
  await timerClock.advance(31_000);
  await cyk.expectCleanExpiry();
  await otherCyk.expectCleanExpiry();
  await cyk.resetFinishedTimer();
  await otherCyk.expectReady();
  await otherCyk.expectReading("00:30");
  await otherCyk.addTenSeconds();
  await otherCyk.expectReading("00:40");
  await cyk.expectReading("00:40");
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

test("Cyk keeps settings through confirmation and a stale save", async ({ cyk, otherCyk }) => {
  const settings = await cyk.open();
  const otherSettings = await otherCyk.open();
  await settings.selectPreset(30);
  await otherSettings.expectWorkSeconds(30);
  await cyk.start();
  await otherCyk.expectRunning();
  await settings.draftWorkSeconds(5);
  await otherCyk.addTenSeconds();
  await cyk.expectNewerSave();
  const apply = await cyk.requestApply();
  await settings.expectWorkSeconds(5);
  await apply.submitDraft();
  await apply.expectConflict();
  await settings.expectWorkSeconds(5);
  await apply.keepDraft();
  await settings.expectWorkSeconds(5);
  await apply.discardAndReload();
  await settings.expectWorkSeconds(30);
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

test("Cyk advances while Gramy is open and keeps its phase after reload", async ({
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
  await workspace.reload();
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

  test("a stale phone save keeps the draft until the teacher accepts the other tab's timer", async ({
    cyk,
    otherCyk,
  }) => {
    const settings = await cyk.open();
    await otherCyk.open();
    await cyk.openSheet();
    await settings.draftWorkSeconds(5);
    await otherCyk.selectPreset(30, "sheet");
    await settings.apply();
    await settings.expectSaveConflict();
    await settings.expectWorkSeconds(5);
    await cyk.closeSheet();
    await cyk.expectPending("05:05");
    await cyk.expectStageError();
    await cyk.expectNewerSave();
    await cyk.discardAndReload();
    await cyk.expectReading("00:30");
    await cyk.expectNoDurationPreview();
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

for (const [width, layout] of [
  [390, "sheet"],
  [1280, "panel"],
] as const) {
  test.describe(`Cyk at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("reselecting a preset replaces an idle extension and unapplied fields", async ({
      cyk,
      timerClock,
    }) => {
      const settings = await cyk.open();
      await cyk.selectPreset(60, layout);
      await cyk.expectReading("01:00");
      for (let i = 0; i < 6; i++) await cyk.addTenSeconds();
      await cyk.expectReading("02:00");
      await cyk.selectPreset(60, layout);
      await cyk.expectReading("01:00");
      if (layout === "sheet") await cyk.openSheet();
      await settings.setDuration("work", 8, 9);
      await settings.selectPreset(60);
      if (layout === "sheet") {
        await cyk.expectSheetClosed();
        await cyk.openSheet();
      }
      await settings.expectWorkMinutes(1);
      await settings.expectWorkSeconds(0);
      if (layout === "sheet") await cyk.closeSheet();
      await cyk.start();
      await cyk.expectReading("01:00");
      await timerClock.advance(1_000);
      await cyk.expectReading("00:59");
    });
  });
}

test("reselecting the saved preset releases a newer timer held back by a draft", async ({
  cyk,
  otherCyk,
}) => {
  const settings = await cyk.open();
  const otherSettings = await otherCyk.open();
  await otherSettings.selectPreset(30);
  await settings.expectWorkSeconds(30);
  await settings.draftWorkSeconds(5);
  await otherSettings.selectPreset(60);
  await cyk.expectNewerSave();
  await settings.expectWorkSeconds(5);
  await settings.discardDraftWithPreset(30);
  await cyk.expectReading("01:00");
  await settings.expectWorkMinutes(1);
  await settings.expectWorkSeconds(0);
});
