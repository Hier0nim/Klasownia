import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import type { Tournament } from "../../../src/app/workspace-schema.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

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
  await second.scoreHomePointByKeyboard();
  await workspace.reload();
  await first.expectTeams("Lisy", "Wilki");
  await first.expectHomeScore(3);
  await gramy.switchCourt(2);
  await second.expectTeams("Sowy", "Rysie");
  await second.expectHomeScore(1);
});
