import { expect } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { lessonBackup } from "../../support/browser/backup-data.ts";
import { test } from "../../support/browser/journey-test.ts";

test("pair forecasts keep pins and the current teams until a draw", async ({
  workspace,
  sklady,
}) => {
  const students = ["Ada", "Jan", "Iga", "Ada", "Leon", "Maja"].map((name, i) => ({
    name,
    id: String(i),
  }));
  const teams = [
    { name: "Lisy", members: students.slice(0, 3) },
    { name: "Sowy", members: students.slice(3) },
  ];
  const locked = students.slice(0, 3).map(({ id }) => id);
  await workspace.open(
    lessonBackup((state) => {
      state.sources.sklady = { classId: "", label: "Lista", students, excluded: [] };
      state.groups = { mode: "count", count: 2, size: 4, locked, teams };
    }),
  );
  await sklady.open();
  await sklady.switchMode("size");
  await sklady.selectPreset("pairs");
  await sklady.expectPreviewTeamCount(3);
  await sklady.expectConstrainedRange("1–3");
  await sklady.expectCurrentCount(2);
  await sklady.setTeamCount(4);
  await sklady.expectPreviewTeamCount(2);
  await sklady.selectPreset("pairs");
  await sklady.expectPreviewTeamCount(3);
  await sklady.switchMode("count");
  await sklady.selectPreset(5);
  await sklady.switchMode("size");
  await sklady.expectQuantity(2);
  await sklady.expectSavedDraw([
    ["Ada 1", "Jan", "Iga"],
    ["Ada 4", "Leon", "Maja"],
  ]);
  const saved: ReturnType<typeof createBackup> = JSON.parse(await workspace.downloadBackup());
  expect(saved.workspace.groups).toMatchObject({ mode: "size", size: 2, count: 5, locked, teams });
});

test("the same preset replaces an invalid draft after resizing without drawing", async ({
  workspace,
  sklady,
  page,
}) => {
  await workspace.open(lessonBackup());
  await sklady.open();
  await sklady.draw();
  const original = await sklady.expectDrawnTeams(4);
  await sklady.selectPreset(3);
  await sklady.tryInvalidQuantity(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await sklady.expectPreviewWithCountFocused();
  await sklady.expectQuantity(0);
  await sklady.toggleSettings();
  await sklady.expectPreviewWithCountFocused();
  await sklady.selectPreset(3);
  await sklady.expectQuantity(3);
  await sklady.expectTeamsUnchanged(original);
  await sklady.toggleSettings();
  await sklady.expectCompactResult();
  await sklady.redrawCompact();
  await sklady.expectDrawnTeams(3);
});

test("a phone draw shows small pairs and keeps setup actions off the board", async ({
  page,
  sklady,
  workspace,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace.open(lessonBackup());
  await sklady.open();
  await sklady.switchMode("size");
  await sklady.selectPreset("pairs");
  await sklady.expectPreviewTeamCount(11);
  await sklady.draw();
  await sklady.expectCompactResult();
  const pairs = await sklady.expectDrawnTeams(11);
  for (const pair of pairs) expect(pair).toHaveLength(2);
  await sklady.showBoardOnPhone();
  await sklady.expectVisibleTeams(pairs);
  await workspace.exitBoard();
  await sklady.toggleSettings();
  await sklady.expectQuantity(2);
});
