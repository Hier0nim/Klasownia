import { expect } from "@playwright/test";
import { TeamEditor } from "../../gramy/browser/team-editor.ts";
import { freshSavedRecords, nativeRecords } from "../../support/browser/native-backup.ts";
import { expectSaveError } from "../../support/browser/confirmation-dialog.ts";
import { failNextWriteTo } from "../../support/browser/write-failure.ts";
import { test } from "../../support/browser/journey-test.ts";

test("archiving a class clears stale Losik and Składy selections", async ({
  classes,
  losik,
  page,
  sklady,
  workspace,
}) => {
  await losik.open();
  await losik.draw();
  await sklady.open();
  await sklady.draw();
  await expect(page.getByTestId("team-card").first()).toBeVisible();
  await classes.open();
  await classes.archiveByKeyboard("7B · przykład");
  await losik.open();
  await expect(page.getByTestId("roster-class-select")).toHaveValue("");
  await expect(page.getByTestId("draw-person")).toBeDisabled();
  await expect(page.getByTestId("attendance-open")).toHaveCount(0);
  await sklady.open();
  await expect(page.getByTestId("roster-class-select")).toHaveValue("");
  await expect(page.getByTestId("teams-draw")).toBeDisabled();
  await expect(page.getByTestId("team-card")).toHaveCount(0);
  await expect(page.getByTestId("attendance-open")).toHaveCount(0);
  const copy = JSON.parse(await workspace.downloadBackup());
  expect(copy.version).toBe(4);
});

test("a failed Paczkomat quick replacement rolls back slot, group and cabinet", async ({
  ocenomat,
  page,
  workspace,
}) => {
  await ocenomat.open();
  let settings = await ocenomat.openTurnSettings();
  await settings.draftQuickList(["Pola Stara", "Adam Stary"]);
  await settings.dialog.confirm();
  await workspace.reload();
  const before = nativeRecords(await workspace.downloadBackup());
  const old = before("quick").find((row) => row.target.tool === "ocenomat")!.value.groupId;
  expect(old).toBeTruthy();
  expect(before("cabinet")[0].value.session?.rosterKey).toBe("class:" + old);

  await ocenomat.open();
  settings = await ocenomat.openTurnSettings();
  await settings.draftQuickList(["Zuzia Nowa", "Maja Nowa"]);
  await failNextWriteTo(page, "cabinets");
  await settings.dialog.submitDraft();
  await settings.dialog.expectSaveError();
  await expect(page.getByTestId("roster-names")).toHaveValue("Zuzia Nowa\nMaja Nowa");
  const rolledBack = await freshSavedRecords(page);
  for (const kind of ["quick", "cabinet", "scope", "profile"] as const)
    expect(rolledBack(kind)).toEqual(before(kind));
  await settings.dialog.confirm();
  await workspace.reload();
  const after = nativeRecords(await workspace.downloadBackup());
  const current = after("quick").find((row) => row.target.tool === "ocenomat")!.value.groupId;
  expect(current).not.toBe(old);
  expect(after("cabinet")[0].value.session?.rosterKey).toBe("class:" + current);
  expect(after("profile").map((row) => row.value.displayName)).toContain("Zuzia Nowa");
});

for (const tool of ["sklady", "gramy"] as const) {
  test(`${tool} retries a team rename after a failed write without reopening the editor`, async ({
    page,
    sklady,
    gramy,
    workspace,
  }) => {
    if (tool === "sklady") {
      await sklady.open();
      await sklady.draw();
      await sklady.expectDrawnTeams(4);
    } else {
      await gramy.open();
      await gramy.quickMatch("keyboard");
      await gramy.startGame();
    }
    const editor =
      tool === "sklady"
        ? await TeamEditor.openDivision(page)
        : await TeamEditor.openLiveByKeyboard(page);
    await editor.renameTeam(tool === "sklady" ? "Drużyna 1" : "Niebiescy", "Sowy");
    await failNextWriteTo(page, tool === "sklady" ? "divisions" : "games");
    await editor.submitDraft();
    await expectSaveError(page.getByTestId("workspace-dialog"));
    await editor.expectName(0, "Sowy");
    await editor.save();
    await workspace.reload();
    const saved = nativeRecords(await workspace.downloadBackup());
    if (tool === "gramy") expect(saved("game")[0].value.data.teams[0].name).toBe("Sowy");
    else {
      const division = saved("division")[0].value;
      if (division.status !== "realized") throw new Error("Missing division");
      expect(division.teams[0].name).toBe("Sowy");
    }
  });
}

test("Paczkomat keeps the same group when naming a quick list and promoting it", async ({
  ocenomat,
  page,
  workspace,
}) => {
  await ocenomat.open();
  const first = await ocenomat.openTurnSettings();
  await first.draftQuickList(["Zosia", "Tomek"]);
  await first.dialog.confirm();
  const before = nativeRecords(await workspace.downloadBackup());
  const id = before("quick").find((slot) => slot.target.tool === "ocenomat")!.value.groupId;
  expect(id).toBeTruthy();

  const naming = await ocenomat.openTurnSettings();
  await naming.nameList("Kółko");
  await failNextWriteTo(page, "cabinets");
  await naming.dialog.submitDraft();
  await naming.dialog.expectSaveError();
  const failed = await freshSavedRecords(page);
  for (const kind of ["quick", "scope", "name", "cabinet"] as const)
    expect(failed(kind)).toEqual(before(kind));
  await naming.dialog.confirm();
  const named = nativeRecords(await workspace.downloadBackup());
  expect(named("scope").find((s) => s.target.groupId === id)?.value.scope).toBe("named");
  expect(named("cabinet")[0]!.value.session?.rosterLabel).toBe("Kółko");

  const promotion = await ocenomat.openTurnSettings();
  await promotion.nameList("Klasa 8");
  await promotion.dialog.confirm();
  const saved = nativeRecords(await workspace.downloadBackup());
  expect(saved("scope").find((s) => s.target.groupId === id)?.value.scope).toBe("class");
  expect(saved("cabinet")[0]!.value.session).toMatchObject({
    rosterKey: "class:" + id,
    rosterLabel: "Klasa 8",
  });
  expect(saved("profile")).toEqual(before("profile"));
});

test("a failed Paczkomat class write leaves attendance and locker turns unchanged until retry", async ({
  ocenomat,
  page,
}) => {
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectClass("demo");
  await settings.attendance.markAbsent("Ala");
  await settings.selectMode("queue");
  const before = await freshSavedRecords(page);
  await failNextWriteTo(page, "cabinets");
  await settings.dialog.submitDraft();
  await settings.dialog.expectSaveError();
  await settings.attendance.expectPresence("Ala", false);
  const failed = await freshSavedRecords(page);
  for (const kind of ["session", "cabinet"] as const) expect(failed(kind)).toEqual(before(kind));
  await settings.dialog.confirm();
  const after = await freshSavedRecords(page);
  const ala = after("profile").find((row) => row.value.displayName === "Ala");
  expect(ala).toBeTruthy();
  expect(after("session")[0]!.value.absentIds).toContain(ala!.target.participantId);
  const session = after("cabinet")[0]!.value.session;
  expect(session).toMatchObject({ rosterKey: "class:demo", mode: "queue" });
  expect(session!.students.map((person) => person.id)).not.toContain(ala!.target.participantId);
});

test("Paczkomat keeps the committed roster when the attendance refresh fails", async ({
  ocenomat,
  page,
  workspace,
}) => {
  await ocenomat.open();
  const settings = await ocenomat.openTurnSettings();
  await settings.selectClass("demo");
  await settings.attendance.markAbsent("Ala");
  await settings.selectMode("queue");
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      if (this.name === "scopes" && this.transaction.mode === "readonly")
        throw new DOMException("Test read failure", "UnknownError");
      return get.apply(this, args);
    };
  });
  await settings.dialog.confirm();
  await ocenomat.turns.expectReadyToDraw();
  await ocenomat.turns.drawQueue();
  const queue = await ocenomat.turns.inspectQueue(21);
  expect(queue).not.toContain("Ala");
  await workspace.reload();
  expect(await ocenomat.turns.inspectQueue(21)).toEqual(queue);
});

test("a failed Składy guest write keeps the guest out and allows retry", async ({
  page,
  sklady,
  workspace,
}) => {
  await sklady.open();
  await sklady.draw();
  const editor = await TeamEditor.openDivision(page);
  await editor.draftGuest(0, "Renata");
  await failNextWriteTo(page, "divisions");
  await editor.submitDraft();
  await expectSaveError(page.getByTestId("workspace-dialog"));
  await editor.expectDraftGuest(0, "Renata");
  await editor.save();
  await workspace.reload();
  const records = nativeRecords(await workspace.downloadBackup());
  const guest = records("profile").find((row) => row.value.displayName === "Renata");
  expect(guest).toBeTruthy();
  const guestId = guest!.target.participantId;
  expect(records("session")[0]!.value.guestIds).toContain(guestId);
  const division = records("division")[0]!.value;
  if (division.status !== "realized") throw new Error("Missing division");
  expect(division.teams.some((team) => team.participantIds.includes(guestId))).toBe(true);
  const teams = await sklady.expectDrawnTeams(4);
  expect(teams.flat()).toContain("Renata");
});

test("a Składy quick roster edit keeps new pupil placement across reload", async ({
  page,
  sklady,
  workspace,
}) => {
  await sklady.open();
  const first = await sklady.chooser.startNew();
  await first.draftRoster(["Ola", "Adam", "Iga", "Jan", "Maja", "Basia", "Asia", "Irena"]);
  await first.submitDraft();
  await first.expectClosed();
  await sklady.draw();
  const teams = page.getByTestId("team-card");
  await expect(teams.first()).toBeVisible();
  const before = await teams.allTextContents();
  expect(before.join("")).not.toContain("Renata");
  const edit = await sklady.chooser.edit();
  await edit.draftRoster(["Renata"]);
  const dialog = page.getByTestId("workspace-dialog");
  const originalRows = await dialog
    .getByTestId("roster-pupil")
    .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
  await failNextWriteTo(page, "divisions");
  await edit.submitDraft();
  await expectSaveError(dialog);
  await expect(page.getByTestId("roster-names")).toHaveValue("Renata");
  expect(
    await dialog
      .getByTestId("roster-pupil")
      .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value)),
  ).toEqual(originalRows);
  await edit.submitDraft();
  await edit.expectClosed();
  await expect(teams.first()).toBeVisible();
  const expected = await teams.allTextContents();
  expect(expected.join("").split("Renata").length - 1).toBe(1);
  await workspace.reload();
  await expect(teams.first()).toBeVisible();
  expect(await teams.allTextContents()).toEqual(expected);
  const records = nativeRecords(await workspace.downloadBackup());
  const renatas = records("profile").filter((row) => row.value.displayName === "Renata");
  expect(renatas).toHaveLength(1);
  const renata = renatas[0]!;
  const division = records("division").find((row) => row.value.status === "realized")!.value;
  if (division.status !== "realized") throw new Error("Missing division");
  expect(
    division.teams.some((team) => team.participantIds.includes(renata.target.participantId)),
  ).toBe(true);
  expect(division.teams.flatMap((team) => team.participantIds)).toContain(
    renata.target.participantId,
  );
});

test("Gramy replay after class deletion stays available with its lineup", async ({
  classes,
  gramy,
  page,
  sklady,
  workspace,
}) => {
  await sklady.open();
  await sklady.setTeamCount(2);
  await sklady.draw();
  await sklady.expectDrawnTeams(2);
  await sklady.sendToGramy();
  const court = await gramy.startGame();
  await court.scoreHomePoint();
  await court.finishMatch();
  await expect(page.getByTestId("game-replay")).toBeVisible();
  await classes.open();
  await classes.deleteByKeyboard("7B · przykład");
  await classes.expectClassAbsent("7B · przykład");
  await gramy.open();
  await page.getByTestId("game-replay").press("Enter");
  const records = nativeRecords(await workspace.downloadBackup())("game");
  const setup = records.find((row) => row.value.data.stage === "setup");
  expect(setup).toBeTruthy();
  expect(setup!.value.roster).toBeUndefined();
  expect(setup!.value.data.teams).toHaveLength(2);
  expect(setup!.value.data.teams.flatMap((team) => team.members).length).toBeGreaterThan(0);
  await workspace.reload();
  await expect(page.getByTestId("page-heading-gramy")).toBeVisible();
  await expect(page.getByTestId("game-team")).toHaveCount(2);
});
