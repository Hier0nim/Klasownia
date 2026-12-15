import { expect } from "@playwright/test";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("sends a drawn division from Składy to a new Gramy draft", async ({
  workspace,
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

  await sklady.sendToGramy();
  await gramy.expectDraftTeams(teams);
  await gramy.typeDraftName(" Piłka 7B");
  await gramy.expectDraftName(" Piłka 7B");
});

test("returns Składy teams to the same class-linked Gramy draft and reloads them", async ({
  workspace,
  sklady,
  gramy,
}) => {
  await workspace.open(
    lessonBackup((state) => {
      delete state.sources.sklady;
    }),
  );
  await gramy.open();
  await gramy.requestTeams("Siatkówka 7B", "demo");
  await sklady.expectLinkedClass("demo");
  await sklady.setTeamCount(3);
  await sklady.draw();
  const teams = await sklady.expectDrawnTeams(3);
  expect(teams.flat()).toHaveLength(22);
  await sklady.sendToGramy();
  await gramy.expectDraftName("Siatkówka 7B");
  await gramy.expectDraftTeams(teams);

  await workspace.reload();
  await gramy.expectDraftName("Siatkówka 7B");
  await gramy.expectClass("demo");
  await gramy.expectDraftTeams(teams);
  const library = await gramy.openLibrary();
  await library.expectLessons(["Siatkówka 7B"]);
});
