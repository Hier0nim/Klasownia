import { expect } from "@playwright/test";
import { lessonBackup } from "../../support/browser/backup-data.ts";
import { test } from "../../support/browser/journey-test.ts";

const pupils = [
  { id: "ada", name: "Ada" },
  { id: "jan", name: "Jan" },
];

function twoPupilLesson() {
  return lessonBackup((state) => {
    state.sources.losik = { classId: "", label: "Lista", students: pupils, excluded: [] };
  });
}

test("Losik keeps keyboard focus through each queue turn and restart", async ({
  workspace,
  losik,
}) => {
  await workspace.open(twoPupilLesson());
  await losik.open();
  await losik.switchToQueueByKeyboard();
  await losik.startQueueByKeyboard();
  const first = await losik.expectQueueTurnFocused();
  await losik.continueQueueByKeyboard();
  const second = await losik.expectQueueTurnFocused();
  expect([first, second].sort()).toEqual(pupils.map((pupil) => pupil.name));
  await losik.continueQueueByKeyboard();
  await losik.expectQueueRestartFocused();
  await losik.continueQueueByKeyboard();
  await losik.expectQueueTurnFocused();
});

test.describe(() => {
  test.use({ reducedMotion: "no-preference" });

  test("Losik settles on the last reel card and keeps that pupil", async ({ workspace, losik }) => {
    await workspace.open(twoPupilLesson());
    await losik.open();
    const selected = await losik.drawWithReel();
    expect(pupils.map((pupil) => pupil.name)).toContain(selected);
    await losik.expectWinner(selected);
  });
});

test.describe(() => {
  test.use({ hasTouch: true, reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "Web: restore Firefox coverage when the local Firefox runner supports touch emulation.",
  );

  test.beforeEach(async ({ page }) => {
    await page.clock.install();
  });

  test("draws by touch without animating when reduced motion is enabled", async ({
    workspace,
    losik,
  }) => {
    await workspace.open(lessonBackup());
    await losik.open();
    await losik.drawByTouch();
    await losik.expectImmediateResult();
    await losik.expectNoTouchHint();
    await losik.returnToDrawByKeyboard();
    await losik.expectKeyboardHint();
  });
});
