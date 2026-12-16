import { expect, type Page } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import type { Tournament } from "../../../src/app/workspace-schema.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";
import { holdWrites, revision } from "../fixtures/storage.ts";

/** Four teams fill two courts for exactly one round. */
function twoCourts() {
  return lessonBackup((state) => {
    state.activities = { gramy: { active: { id: "cup", name: "Puchar" }, saved: [] } };
    const { game } = state;
    game.teams = ["Sowy", "Lisy", "Wilki", "Rysie"].map((name) => ({ name, members: [] }));
    game.courts = 2;
    game.duration = 4;
  });
}

test.use({ viewport: { width: 390, height: 844 } });

test("switching courts keeps the live assignments and score focus when the other clock expires", async ({
  page,
  workspace,
  gramy,
}) => {
  await page.clock.install();
  await workspace.open(twoCourts());
  await gramy.open();
  const first = await gramy.startGame();
  await first.expectTeams("Sowy", "Rysie");
  await first.startClock();
  await gramy.expectRunningIndicator(1, true);
  const second = await gramy.switchCourt(2);
  await first.expectHidden();
  await second.expectTeams("Lisy", "Wilki");
  await second.scoreHomePointByKeyboard();
  await page.clock.fastForward(5 * 60_000);
  await gramy.expectRunningIndicator(1, false);
  await second.expectHomePointFocused();
  await gramy.pauseByKeyboard();
  await second.expectPaused();
  await gramy.switchCourt(1);
  await first.expectPaused();
  await gramy.resumeByKeyboard();
  await first.expectExpired();
  await first.expectHomeScore(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await gramy.expectAllCourts(2);
  await second.expectHomeScore(1);
  await workspace.reload();
  await first.expectTeams("Sowy", "Rysie");
  await first.expectExpired();
  await second.expectTeams("Lisy", "Wilki");
  await second.expectHomeScore(1);
});

test("the setup plan matches both courts and the final board ranks only completed results", async ({
  workspace,
  gramy,
}) => {
  await workspace.open(twoCourts());
  await gramy.open();
  const plan = await gramy.openPlan();
  await plan.expectFixtures(["Sowy", "Lisy"], ["Rysie", "Wilki"]);
  const first = await gramy.startGame();
  await first.scoreHomePoint();
  const second = await gramy.switchCourt(2);
  await second.scoreHomePoint();
  await second.scoreHomePoint();
  await gramy.switchCourt(1);
  await first.finishMatch();
  await gramy.switchCourt(2);
  await workspace.toolMenu("gramy").enterBoard();
  await second.finishMatch();
  const ranked = ["Lisy", "Sowy", "Rysie", "Wilki"];
  await gramy.expectFinalStandings(ranked, [3, 3, 0, 0]);
  await workspace.exitBoard();
  const results = await gramy.openPlan();
  await results.expectFixtures(["Sowy", "Lisy"], ["Rysie", "Wilki"]);
  await results.expectFinalResults(["1 : 0", "2 : 0"]);
  await gramy.expectFinalStandings(ranked, [3, 3, 0, 0]);
  await gramy.replayByKeyboard();
  await gramy.expectCourtCount(2);
  const library = await gramy.openLibrary();
  await library.inspectFinishedGame("Puchar");
  const history = await library.openTournamentPlan();
  await history.expectFinalResults(["1 : 0", "2 : 0"]);
  await library.dismissDetails();
  await gramy.expectLibraryTriggerFocused();
});

/** The saved lineup predates the new team names and reverses the draft order. */
function recordedFinal(game: Tournament): Tournament {
  return {
    ...game,
    teams: ["Nowa A", "Nowa B"].map((name) => ({ name, members: [] })),
    stage: "finished",
    matches: [
      {
        a: 1,
        b: 0,
        court: 1,
        slot: 1,
        started: true,
        done: true,
        clock: { seconds: 240, left: 0, ends: 0 },
        score: [121, 102],
        teams: [
          { name: "Lisy", members: [] },
          { name: "Sowy", members: [] },
        ],
      },
    ],
  };
}

test("inspecting a saved final uses the recorded teams without changing the open game", async ({
  workspace,
  gramy,
}) => {
  const title = "Finał 6B";
  const backup = lessonBackup((state) => {
    state.activities = {
      gramy: {
        active: { id: "current", name: "Próba" },
        saved: [{ id: "final", name: title, data: recordedFinal(state.game) }],
      },
    };
  });
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  const library = await gramy.openLibrary();
  await library.inspectFinishedGame(title);
  await library.expectMatchWithoutRoster(["Lisy", "Sowy"], [121, 102]);
  await library.dismissDetails();
  await gramy.expectLibraryTriggerFocused();
  await gramy.expectSetupVisible();
  const dialog = await workspace.toolMenu("gramy").openBackup();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await dialog.download("backup"));
  expect(saved.workspace).toEqual(original.workspace);
});

test("the single final shows the recorded names and points instead of a tournament table", async ({
  page,
  workspace,
  gramy,
}) => {
  const backup = lessonBackup((state) => {
    state.game = recordedFinal(state.game);
  });
  await workspace.open(backup);
  await gramy.open();
  await gramy.expectSingleResult(["Lisy", "Sowy"], [121, 102]);
  await page.setViewportSize({ width: 420, height: 880 });
  await gramy.expectSingleResult(["Lisy", "Sowy"], [121, 102]);
  await gramy.replayByKeyboard();
  await gramy.expectSingleMatch(4);
  const replay = await gramy.startGame();
  await workspace.toolMenu("gramy").enterBoard();
  await replay.scoreHomePointByKeyboard();
  await replay.finishMatch();
  await gramy.expectSingleResult(["Nowa A", "Nowa B"], [1, 0]);
  await workspace.exitBoard();
});

test("switching between a manual assignment and a live match leaves both courts in place", async ({
  page,
  workspace,
  gramy,
}) => {
  const backup = lessonBackup(({ game }) => {
    game.teams = ["Sowy", "Lisy", "Wilki", "Rysie"].map((name) => ({ name, members: [] }));
    game.stage = "live";
    game.courts = 2;
    game.courtChoices = { 2: 0 };
    game.matches = [
      {
        a: 0,
        b: 3,
        slot: 1,
        court: 1,
        started: false,
        done: false,
        clock: { seconds: 240, left: 240, ends: 0 },
        score: [0, 0],
      },
      {
        a: 1,
        b: 2,
        slot: 1,
        court: 1,
        started: true,
        done: false,
        clock: { seconds: 240, left: 200, ends: 0 },
        score: [3, 2],
      },
    ];
  });
  await workspace.open(backup);
  await gramy.open();
  const first = gramy.followFirstCourt();
  await first.expectTeams("Lisy", "Wilki");
  const second = await gramy.switchCourt(2);
  await second.expectTeams("Sowy", "Rysie");
  const before = await revision(page);
  await second.scoreHomePointByKeyboard();
  await expect.poll(() => revision(page)).toBe(before + 1);
  await workspace.reload();
  await first.expectTeams("Lisy", "Wilki");
  await first.expectHomeScore(3);
  await gramy.switchCourt(2);
  await second.expectTeams("Sowy", "Rysie");
  await second.expectHomeScore(1);
});

/** Check cancellation without navigating away or relying on automatic dialog handling. */
function warnsBeforeUnload(page: Page) {
  return page.evaluate(
    () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
  );
}

test("reloading with queued points warns until the scores commit", async ({
  page,
  workspace,
  gramy,
}) => {
  await workspace.open(twoCourts());
  await gramy.open();
  const first = await gramy.startGame();
  await first.expectTeams("Sowy", "Rysie");
  const blocker = await holdWrites(page);
  try {
    await first.scoreHomePointByKeyboard();
    await first.scoreHomePointByKeyboard();
    const [warning] = await Promise.all([
      page.waitForEvent("dialog").then(async (dialog) => {
        await dialog.dismiss();
        return dialog.type();
      }),
      page.evaluate(() => location.reload()),
    ]);
    expect(warning).toBe("beforeunload");
    await first.expectHomeScore(2);
  } finally {
    await blocker.evaluate((release) => release());
  }
  const backup = await workspace.toolMenu("gramy").openBackup();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await backup.download("backup"));
  expect(saved.workspace.game.matches[0].score).toEqual([2, 0]);
  expect(await warnsBeforeUnload(page)).toBe(false);
  await workspace.reload();
  await first.expectHomeScore(2);
});

const longName = "KoszykarzeBezSpacjiZBardzoDługąNazwąDrużyny";

/** A completed fixture precedes the available pairs. The last pair is assigned manually. */
function matchChoices(courts = 1) {
  return lessonBackup(({ game }) => {
    game.stage = "live";
    game.courts = courts;
    game.teams = [
      "Sowy",
      "Lisy",
      longName,
      "Wilki",
      "Orły",
      "Koty",
      "Pumy",
      "Rysie",
      "Węże",
      "Żaby",
      "Jeże",
      "Kos",
      "Kruki",
      "Wróble",
    ].map((name) => ({ name, members: [] }));
    game.matches = game.teams.slice(1).map((_, index) => ({
      a: index + 1,
      b: 0,
      court: 1,
      slot: index + 1,
      started: index === 0,
      done: index === 0,
      clock: { seconds: 240, left: 240, ends: 0 },
      score: [0, 0],
    }));
    game.courtChoices = { 1: 12 };
  });
}

test("the selected pairing stays in view on a short screen and arrow selection saves its fixture index", async ({
  page,
  context,
  workspace,
  gramy,
}) => {
  await page.setViewportSize({ width: 844, height: 320 });
  const backup = matchChoices();
  const original: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  const court = gramy.followFirstCourt();
  await court.expectTeams("Wróble", "Sowy");
  const before = await context.storageState({ indexedDB: true });
  await court.openMatchPicker("keyboard");
  await court.expectMatchFocused();
  await court.expectScrollableChoices(12);
  await court.cancelMatchByKeyboard();
  await court.expectPickerFocused();
  await court.openMatchPicker("keyboard");
  await court.selectPair("Kruki", "Sowy", "arrow-up");
  await court.discardMatchChange();
  await court.expectPickerFocused();
  await court.expectTeams("Wróble", "Sowy");
  expect(await context.storageState({ indexedDB: true })).toEqual(before);
  const picker = await court.openMatchPicker("keyboard");
  await court.selectPair("Kruki", "Sowy", "arrow-up");
  await picker.confirm();
  await court.expectPickerFocused();
  await workspace.reload();
  await court.expectTeams("Kruki", "Sowy");
  const dialog = await workspace.toolMenu("gramy").openBackup();
  const saved: ReturnType<typeof createBackup> = JSON.parse(await dialog.download("backup"));
  expect(saved.workspace.game).toEqual({ ...original.workspace.game, courtChoices: { 1: 11 } });
});

test.describe(() => {
  test.use({
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
    viewport: { width: 320, height: 480 },
  });
  test("a phone shows the assigned pair and lets the teacher pick a wrapped team name", async ({
    browserName,
    workspace,
    gramy,
  }) => {
    await workspace.open(matchChoices());
    await gramy.open();
    const court = gramy.followFirstCourt();
    const input = browserName === "chromium" ? "touch" : "click";
    const picker = await court.openMatchPicker(input);
    await court.expectPhoneChoice("Wróble", "Sowy");
    await court.expectScrollableChoices(12);
    await court.selectPair(longName, "Sowy", input);
    await picker.confirm();
    await court.expectTeams(longName, "Sowy");
  });
});

test("an empty court defaults to the first playable pair, skipping completed fixtures", async ({
  workspace,
  gramy,
}) => {
  await workspace.open(matchChoices(2));
  await gramy.open();
  const second = await gramy.switchCourt(2);
  const picker = await second.openMatchPicker();
  await second.expectPhoneChoice(longName, "Sowy");
  await picker.confirm();
  await second.expectTeams(longName, "Sowy");
  await workspace.reload();
  await gramy.switchCourt(2);
  await second.expectTeams(longName, "Sowy");
});

test("discarding a stale match choice keeps the other tab's paused game and assigned pair", async ({
  workspace,
  gramy,
  otherGramy,
}) => {
  await workspace.open(matchChoices());
  await gramy.open();
  await otherGramy.open();
  const court = gramy.followFirstCourt();
  const picker = await court.openMatchPicker("keyboard");
  await court.selectPair("Wilki", "Sowy", "click");
  await otherGramy.pauseByKeyboard();
  await otherGramy.expectPaused();
  await picker.submitDraft();
  await picker.expectConflict();
  await picker.discardAndReload();
  await gramy.expectPaused();
  await court.expectTeams("Wróble", "Sowy");
});
