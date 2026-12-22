import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { TeamEditor } from "./team-editor.ts";
import { lessonBackup, gameBackup } from "../../support/browser/backup-data.ts";
import { test } from "../../support/browser/journey-test.ts";
import { nativeRecords } from "../../support/browser/native-backup.ts";

test("switching groups during a request returns teams to the matching draft", async ({
  classes,
  page,
  gramy,
  sklady,
  workspace,
}) => {
  await classes.open();
  await classes.add("8A", ["Ada", "Jan", "Ewa", "Maja"]);
  const id = nativeRecords(await workspace.downloadBackup())("name").find(
    (r) => r.value.name === "8A",
  )!.target.groupId;
  await sklady.open();
  await sklady.draw();
  await sklady.sendToGramy();
  await gramy.expectSetupVisible();
  await gramy.newGameByKeyboard();
  await gramy.requestTeams("Turniej 8A", id);
  await sklady.expectLinkedClass(id);
  await page.getByTestId("roster-summary").click();
  await page.getByTestId("roster-class-select").selectOption("demo");
  await sklady.expectDrawnTeams(4);
  await sklady.sendToGramy();
  await page.getByRole("button", { name: "Zastąp drużyny" }).click();
  await gramy.expectSetupVisible();
  const games = nativeRecords(await workspace.downloadBackup())("game");
  expect(games.filter((r) => r.value.roster?.classId === "demo")).toHaveLength(1);
  expect(games.find((r) => r.value.roster?.classId === id)?.value.header.name).toBe("Turniej 8A");
});

test("repeated handoffs preserve team IDs and replace one draft after confirmation", async ({
  sklady,
  gramy,
  workspace,
  page,
}) => {
  await sklady.open();
  await sklady.draw();
  const first = await sklady.expectDrawnTeams(4);
  await sklady.sendToGramy();
  await gramy.expectDraftTeams(first);
  const before = nativeRecords(await workspace.downloadBackup())("game")[0];
  await sklady.open();
  await sklady.draw();
  const second = await sklady.expectDrawnTeams(4);
  await sklady.sendToGramy();
  await page.getByRole("button", { name: "Zastąp drużyny" }).click();
  await gramy.expectDraftTeams(second);
  await workspace.reload();
  await gramy.expectDraftTeams(second);
  const records = nativeRecords(await workspace.downloadBackup());
  expect(records("game").map((row) => row.target)).toEqual([before.target]);
  const game = records("game")[0].value.data;
  const division = records("division")[0].value;
  if (division.status !== "realized") throw new Error("Missing division");
  expect(
    game.teams.map(({ teamId, members }) => ({
      teamId,
      participantIds: members.map((person) => person.id),
    })),
  ).toEqual(division.teams.map(({ teamId, participantIds }) => ({ teamId, participantIds })));
  const ids = game.teams.map((team) => team.teamId);
  expect(ids.every(Boolean)).toBe(true);
  expect(new Set(ids).size).toBe(4);
});

test("sends a drawn division from Składy to a new Gramy draft", async ({
  workspace,
  page,
  sklady,
  gramy,
}) => {
  await workspace.open(lessonBackup());
  await sklady.open();
  await sklady.setTeamCount(2);
  await sklady.expectPreviewWithCountFocused();
  await sklady.increaseTeamCountByKeyboard();
  await sklady.expectPreviewTeamCount(3);
  await sklady.expectNoDraw();
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(3);
  expect(teams.map((team) => team.length).sort()).toEqual([7, 7, 8]);
  await sklady.cancelTeamEdit();
  await sklady.expectEditFocused();
  const editor = await TeamEditor.openDivision(page);
  const moved = teams[0].shift()!;
  await editor.renameTeam(await editor.teamOf(moved), "Sowy");
  const destination = await editor.teamOf(teams[1][0]);
  await editor.cancelMove(moved, destination);
  await editor.moveMember(moved, destination, "keyboard");
  teams[1].push(moved);
  await editor.save();
  await sklady.expectEditFocused();

  await sklady.sendToGramy();
  await gramy.expectDraftTeams(teams);
  await gramy.typeDraftName(" Piłka 7B");
  await gramy.expectDraftName(" Piłka 7B");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const pupil = saved.classes[0].students.find((member) => member.name === moved)!;
  expect(saved.groups.locked).toEqual([pupil.id]);
  expect(saved.game.teams).toEqual(saved.groups.teams);
  expect(saved.game.teams[0]).toMatchObject({ name: "Sowy", color: 0 });
  expect(saved.game.teams[1].members.at(-1)).toEqual(pupil);
});

test("returns Składy teams to the same class-linked Gramy draft", async ({
  workspace,
  page,
  sklady,
  gramy,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      delete state.sources.sklady;
      state.activities = { gramy: { active: { id: "draft-7b", name: "" }, saved: [] } };
    }),
  );
  await gramy.open();
  await gramy.requestTeams("Siatkówka 7B", "demo");
  await sklady.expectLinkedClass("demo");
  await sklady.setTeamCount(3);
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(3);
  expect(teams.flat()).toHaveLength(22);
  const editor = await TeamEditor.openDivision(page);
  await editor.draftGuest(await editor.teamOf(teams[2][0]), "Jan;Jan");
  await editor.save();
  teams[2].push("Jan 23", "Jan 24");
  await sklady.sendToGramy();
  await gramy.expectDraftName("Siatkówka 7B");
  await gramy.expectDraftTeams(teams);
  await gramy.expectClass("demo");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.activities?.gramy?.active.id).toBe("draft-7b");
  const guests = saved.game.teams[2].members.slice(-2);
  expect(guests[0].id).not.toBe(guests[1].id);
  expect(saved.groups.locked).toEqual(guests.map((guest) => guest.id));
  expect(saved.sources.gramy.students.slice(-2)).toEqual(guests);
  const library = await gramy.openLibrary();
  await library.expectLessons(["Siatkówka 7B"]);
});

test.describe(() => {
  test.use({
    hasTouch: async ({ browserName }, use) => use(browserName === "chromium"),
    viewport: { width: 390, height: 844 },
  });
  test("a phone switches from a short pair to tabs and follows a moved pupil", async ({
    workspace,
    gramy,
    browserName,
  }) => {
    await workspace.open(gameBackup(["Sowy", "Lisy"]));
    await gramy.open();
    const editor = await gramy.editTeams();
    await editor.expectShortPair();
    await editor.addGuests("Lisy", "Ada\nIga;Ola\tJan;Tola;Ewa");
    await editor.expectActiveTeam("Lisy");
    await editor.markAbsent("Ada");
    await editor.moveMember("Ada", "Sowy", browserName === "chromium" ? "touch" : "keyboard");
    await editor.expectActiveTeam("Sowy");
    await editor.draftGuest("Sowy", "Zosia");
    await editor.switchTeam("Lisy");
    await editor.switchTeam("Sowy");
    await editor.expectDraftGuest("Sowy", "Zosia");
    await editor.save();
    await gramy.expectDraftTeams([
      ["Ada", "Zosia"],
      ["Iga", "Ola", "Jan", "Tola", "Ewa"],
    ]);
    const backup = await workspace.toolMenu("gramy").openBackup();
    const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
      await backup.download(),
    );
    expect(saved.game.teams[0].members[0]).toMatchObject({ absent: true, temporary: true });
  });
});

test("repeated pupil IDs within and across teams block editing but survive export", async ({
  workspace,
  page,
  sklady,
  gramy,
}) => {
  const backup = lessonBackup((state) => {
    const [first, second, third] = state.classes[0].students;
    const duplicate = { ...second, id: first.id };
    state.groups.teams = [
      { name: "Sowy", members: [first, duplicate] },
      { name: "Lisy", members: [third] },
    ];
    state.game.teams = [
      { name: "Sowy", members: [first] },
      { name: "Lisy", members: [duplicate, third] },
    ];
  });
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await sklady.open();
  await TeamEditor.expectBlockedEdit(page, "sklady");
  await gramy.open();
  await TeamEditor.expectBlockedEdit(page, "gramy");
  const court = await gramy.startGame();
  await court.expectHomeScore(0);
  await TeamEditor.expectBlockedEdit(page, "gramy");
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.groups.teams).toEqual(original.groups.teams);
  const teamIds = saved.game.teams.map((team) => team.teamId);
  expect(teamIds.every(Boolean)).toBe(true);
  expect(new Set(teamIds).size).toBe(2);
  expect(saved.game.teams.map(({ teamId, ...team }) => team)).toEqual(original.game.teams);
});

test("live edits preserve team indices and completed lineups", async ({
  workspace,
  page,
  gramy,
}) => {
  const backup = lessonBackup((state) => {
    state.game.stage = "live";
    state.game.teams = ["Sowy", "Lisy", "Wilki"].map((name, index) => ({
      name,
      color: 5 - index,
      members: [state.classes[0].students[index]],
    }));
    state.game.matches = [true, false].map((done, index) => ({
      a: 0,
      b: index + 1,
      slot: index + 1,
      court: 1,
      started: done,
      done,
      clock: { seconds: 240, left: done ? 0 : 240, ends: 0 },
      score: [0, 0],
    }));
  });
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  const editor = await TeamEditor.openLiveByKeyboard(page);
  const pupil = original.game.teams[0].members[0].name;
  await editor.markAbsent(pupil);
  await editor.moveMember(pupil, "Wilki", "keyboard");
  await editor.save();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  const teams = original.game.teams;
  expect(saved.game.matches[0].teams).toEqual(teams.slice(0, 2));
  expect(saved.game.matches.map(({ a, b }) => [a, b])).toEqual([
    [0, 1],
    [0, 2],
  ]);
  expect(saved.game.teams).toEqual([
    { ...teams[0], members: [] },
    teams[1],
    { ...teams[2], members: [...teams[2].members, { ...teams[0].members[0], absent: true }] },
  ]);
});

test("resizing a desktop rename to phone tabs keeps the edited team focused", async ({
  workspace,
  gramy,
  page,
}) => {
  await workspace.open(gameBackup(["Sowy", "Lisy", "Wilki"]));
  await gramy.open();
  const editor = await gramy.editTeams();
  await editor.draftName("Lisy", "Rysie");
  await editor.expectNameFocused("Rysie");
  await page.setViewportSize({ width: 390, height: 844 });
  await editor.expectNameFocused("Rysie");
  await editor.discardChanges();
});
