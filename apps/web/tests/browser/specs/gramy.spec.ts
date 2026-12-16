import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { gameBackup, lessonBackup, scoredGameBackup } from "../data/backup-data.ts";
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

test.describe(() => {
  test.use({
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
    viewport: { width: 390, height: 844 },
  });

  test("a quick match starts fresh, replays at zero and pauses when the tournament reopens", async ({
    workspace,
    gramy,
    page,
    browserName,
  }) => {
    const title = "Puchar 6B";
    const backup = lessonBackup((state) => {
      state.activities = { gramy: { active: { id: "cup", name: title }, saved: [] } };
      state.sources.gramy = state.sources.sklady;
      state.game.teams = ["Sowy", "Lisy", "Wilki", "Rysie"].map((name) => ({
        name,
        members: [],
      }));
      state.game.courts = 2;
      state.game.duration = 2;
      state.game.minutes = 2;
    });
    await workspace.open(backup);
    await gramy.open();
    await gramy.newGameByKeyboard();
    await gramy.expectChooser();
    // The local Firefox runner does not emulate touch.
    await gramy.quickMatch(browserName === "chromium" ? "touch" : "keyboard");
    await gramy.expectSingleMatch(4);
    await gramy.expectClass("");
    const court = await gramy.startGame();
    await court.scoreHomePoint();
    await gramy.expectScores(1, 0);
    await court.finishMatch();
    await gramy.replayByKeyboard();
    await gramy.expectSingleMatch(4);
    const replay = await gramy.startGame();
    await gramy.expectScores(0, 0);
    await replay.startClock();
    const library = await gramy.openLibrary();
    await library.openLesson(title);
    await workspace.reload();
    await gramy.expectDraftName(title);
    await gramy.expectClass("demo");
    await gramy.expectCourtCount(2);
    await gramy.expectPlannedMinutes(2);
    await page.setViewportSize({ width: 1366, height: 820 });
    const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
    const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
      await workspace.downloadBackup(),
    );
    expect(saved.game).toEqual(original.game);
    expect(saved.sources.gramy).toEqual(original.sources.gramy);
    expect(saved.activities?.gramy?.active).toEqual(original.activities?.gramy?.active);
    const history = saved.activities?.gramy?.saved ?? [];
    expect(history).toHaveLength(2);
    const [paused, finished] = history;
    expect(paused.data.stage).toBe("paused");
    expect(paused.data.matches[0].clock.ends).toBe(0);
    expect(paused.data.matches[0].resumeOnSession).toBe(true);
    expect(paused.data.duration).toBe(30);
    expect(paused.data.teams).toEqual(finished.data.teams);
    expect(finished.data.stage).toBe("finished");
    expect(finished.data.matches[0].score).toEqual([1, 0]);
  });
});

test("a replay keeps the class snapshot and leaves the completed game in history", async ({
  workspace,
  gramy,
}) => {
  const active = { id: "cup", name: "Puchar" };
  const backup = scoredGameBackup("finished", active);
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  await gramy.expectSingleResult(["A", "B"], []);
  await gramy.replayByKeyboard();
  await workspace.reload();
  await gramy.expectDraftName(original.sources.gramy.label);
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.sources.gramy).toEqual(original.sources.gramy);
  expect(saved.game).toEqual({ ...original.game, stage: "setup", matches: [], courtChoices: {} });
  expect(saved.activities?.gramy?.saved).toEqual([
    { ...active, data: original.game, roster: original.sources.gramy },
  ]);
});

test("a new game after a final drops the old class, teams and rules", async ({
  workspace,
  gramy,
}) => {
  await workspace.open(scoredGameBackup("finished", { id: "cup", name: "Puchar" }));
  await gramy.open();
  await gramy.newGameByKeyboard();
  await workspace.reload();
  await gramy.expectChooser();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.sources.gramy).toBeUndefined();
  const { courtChoices = {}, ...draft } = saved.game;
  expect(courtChoices).toEqual({});
  expect(draft).toEqual({
    stage: "setup",
    courts: 1,
    duration: 30,
    minutes: 4,
    change: 1,
    score: true,
    teams: [],
    matches: [],
  });
});

/** A named setup with a guest and a replacement class containing namesakes. */
function linkedGameBackup() {
  return lessonBackup((state) => {
    state.activities = { gramy: { active: { id: "cup", name: "Puchar" }, saved: [] } };
    state.sources.gramy = state.sources.sklady;
    const [first, second] = state.sources.gramy.students;
    state.game.teams = [
      { name: "Sowy", color: 4, members: [first] },
      { name: "Lisy", color: 1, members: [second, { id: "g", name: "Gość", temporary: true }] },
      { name: "Wilki", color: 0, members: [] },
    ];
    state.game.minutes = 7;
    state.game.score = false;
    state.classes.push({
      id: "next",
      name: "6B",
      students: ["Ewa", "Ewa", "Ada", "Jan", "Ala"].map((name, i) => ({ id: `next-${i}`, name })),
    });
  });
}

test("only confirming a class change replaces the players across the existing teams", async ({
  workspace,
  gramy,
}) => {
  const backup = linkedGameBackup();
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  await gramy.openClassSettings();
  const pending = await gramy.requestClassChange("next");
  await gramy.expectClass("demo");
  await pending.cancel();
  await gramy.expectClassFocused();
  await gramy.expectClass("demo");
  await gramy.expectDraftTeams(
    original.game.teams.map((team) => team.members.map((member) => member.name)),
  );
  const change = await gramy.requestClassChange("next");
  await change.confirm();
  await gramy.expectClassFocused();
  await gramy.expectClass("next");
  await workspace.reload();
  await gramy.expectClass("next");
  await gramy.expectDraftName("Puchar");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const entry = original.classes[1];
  expect(saved.sources.gramy).toEqual({
    classId: entry.id,
    label: entry.name,
    students: entry.students,
    excluded: [],
  });
  const { teams, ...rules } = saved.game;
  const { teams: oldTeams, ...originalRules } = original.game;
  expect(rules).toEqual(originalRules);
  expect(teams.map(({ name, color }) => ({ name, color }))).toEqual(
    oldTeams.map(({ name, color }) => ({ name, color })),
  );
  expect(teams.map((team) => team.members.length)).toEqual([2, 2, 1]);
  expect(teams.flatMap((team) => team.members.map((member) => member.id)).sort()).toEqual(
    entry.students.map((student) => student.id).sort(),
  );
  expect(saved.activities?.gramy).toEqual(original.activities?.gramy);
  expect(saved.classes).toEqual(original.classes);
});

test("Escape keeps the class, and confirming detachment saves the same players", async ({
  workspace,
  gramy,
}) => {
  const backup = linkedGameBackup();
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  await gramy.openClassSettings();
  const pending = await gramy.requestClassChange("");
  await pending.dismissByEscape();
  await gramy.expectClassFocused();
  await workspace.reload();
  await gramy.expectClass("demo");
  await gramy.openClassSettings();
  const detach = await gramy.requestClassChange("");
  await detach.confirm();
  await gramy.expectClassFocused();
  await workspace.reload();
  await gramy.expectClass("");
  await gramy.expectDraftName("Puchar");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.sources.gramy).toBeUndefined();
  expect(saved.game).toEqual(original.game);
});

test("a stale redraw cannot overwrite a match started in another tab", async ({
  workspace,
  gramy,
  otherGramy,
}) => {
  await workspace.open(linkedGameBackup());
  await gramy.open();
  await otherGramy.open();
  await gramy.openClassSettings();
  const change = await gramy.requestClassChange("next");
  await otherGramy.startGame();
  await otherGramy.pauseByKeyboard();
  await otherGramy.expectPaused();
  await change.submitDraft();
  await change.expectConflict();
  await change.keepDraft();
  await change.expectConflict();
  await gramy.expectClass("demo");
  await change.discardAndReload();
  await gramy.expectPaused();
});
