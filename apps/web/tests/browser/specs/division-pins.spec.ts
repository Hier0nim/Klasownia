import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test } from "../fixtures/journey-test.ts";

test("reducing the team count releases only the removed team's pin after confirmation", async ({
  workspace,
  sklady,
}) => {
  const ala = { id: "a", name: "Ala" };
  const jan = { id: "j", name: "Jan" };
  const guest = { id: "g", name: "Gość", temporary: true };
  const teams = [
    { name: "Lisy", members: [ala] },
    { name: "Wilki", members: [jan] },
    { name: "Sowy", members: [guest] },
  ];
  const locked = [ala.id, guest.id];
  await workspace.open(
    lessonBackup((state) => {
      state.sources.sklady = {
        classId: "",
        label: "Lista",
        students: [ala, jan, guest],
        excluded: [],
      };
      state.groups = { mode: "count", count: 3, size: 2, teams, locked };
    }),
  );
  await sklady.open();
  await sklady.decreaseTeamCountByKeyboard();
  await sklady.expectPreviewTeamCount(2);
  const original = [[ala.name], [jan.name], [guest.name]];
  await sklady.expectSavedDraw(original);
  await sklady.cancelRedraw();
  await sklady.expectSavedDraw(original);
  const cancelled: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(cancelled.workspace.groups).toMatchObject({ teams, locked, count: 2 });

  await sklady.confirmRedraw();
  await sklady.expectDrawFocused();
  const drawn = await sklady.expectDrawnTeams(2);
  expect(drawn.flat().sort()).toEqual([ala.name, guest.name, jan.name]);
  await workspace.reload();
  await sklady.expectSavedDraw(drawn);
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(saved.workspace.groups.locked).toEqual([ala.id]);
  expect(saved.workspace.groups.teams.find(({ name }) => name === "Lisy")?.members).toContainEqual(
    ala,
  );
});

test("phone redraws return to the result only after a successful draw", async ({
  workspace,
  sklady,
  page,
}) => {
  const students = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, name: `Uczeń ${i}` }));
  const teams = Array.from({ length: 4 }, (_, i) => ({
    name: `Grupa ${i}`,
    members: students.slice(i * 15, (i + 1) * 15),
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace.open(
    lessonBackup((state) => {
      state.sources.sklady = { classId: "", label: "Lista", students, excluded: [] };
      state.groups = { mode: "count", count: 4, size: 4, locked: [teams[2].members[0].id], teams };
    }),
  );
  await sklady.open();
  await sklady.toggleSettings();
  await sklady.selectPreset(3);
  await sklady.scrollToSettings();
  await sklady.drawByKeyboard();
  await sklady.expectResultAtTop();
  const original = await sklady.expectDrawnTeams(3);

  await sklady.toggleSettings();
  await sklady.selectPreset(2);
  await sklady.scrollToSettings();
  await sklady.cancelRedraw();
  await sklady.expectSavedDraw(original);
  await sklady.confirmRedraw();
  await sklady.expectResultAtTop();
  await sklady.expectDrawnTeams(2);
});
