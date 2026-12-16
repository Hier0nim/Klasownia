import { expect, type Page } from "@playwright/test";
import type { createBackup } from "../../../src/app/backup.ts";
import { databaseName } from "../../../src/app/indexed-storage.ts";
import { MatchCompletion } from "../components/match-completion.ts";
import { TeamEditor } from "../components/team-editor.ts";
import { lessonBackup } from "../data/backup-data.ts";
import { test as base } from "../fixtures/journey-test.ts";

const test = base.extend<{ match: MatchCompletion }>({
  match: async ({ page }, use) => use(new MatchCompletion(page)),
});

/** The fixture order differs from the roster order. Older saves omit the frozen pair. */
function tournament(score: boolean, historical = false) {
  return lessonBackup(({ game }) => {
    game.stage = "live";
    game.score = score;
    game.teams = ["Lisy", "Rysie", "Sowy"].map((name, index) => ({
      name,
      members: [{ id: `p-${index}`, name: ["Ala", "Mila", "Ewa"][index] }],
    }));
    game.matches = [
      [2, 0],
      [1, 2],
    ].map(([a, b], index) => ({
      a,
      b,
      slot: index + 1,
      court: 1,
      started: historical && index === 0,
      done: historical && index === 0,
      score: score && historical && index === 0 ? [3, 2] : [0, 0],
      clock: { seconds: 240, left: 240, ends: 0 },
    }));
  });
}

/** Read the committed revision independently of the visible game. */
async function revision(page: Page) {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction("snapshots").objectStore("snapshots").get("revision");
          read.onsuccess = () => resolve(read.result);
          read.onerror = () => reject(read.error);
          db.close();
        };
      }),
    databaseName,
  );
}

for (const score of [true, false]) {
  test(`finishing an unstarted ${score ? "scored" : "unscored"} fixture saves only on confirmation`, async ({
    page,
    workspace,
    gramy,
    match,
  }) => {
    const backup = tournament(score);
    const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
    await workspace.open(backup);
    await gramy.open();
    const before = await revision(page);
    const first = await match.requestFinish();
    await first.cancel();
    await match.expectCancelled();
    const second = await match.requestFinish();
    await second.dismissByEscape();
    await match.expectCancelled();
    expect(await revision(page)).toBe(before);
    const last = await match.requestFinish();
    await last.confirm();
    await match.expectCompleted();
    expect(await revision(page)).toBe(before + 1);
    await workspace.reload();
    const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
      await workspace.downloadBackup(),
    );
    expect(saved.game.matches).toEqual([
      {
        ...original.game.matches[0],
        done: true,
        teams: [original.game.teams[2], original.game.teams[0]],
      },
      original.game.matches[1],
    ]);
  });
}

test("confirming the last fixture focuses the main landmark and finishes the tournament", async ({
  workspace,
  gramy,
  match,
}) => {
  await workspace.open(tournament(false, true));
  await gramy.open();
  const pending = await match.requestFinish();
  await pending.confirm();
  await match.expectFinished();
  await workspace.reload();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.game.stage).toBe("finished");
  expect(saved.game.matches.map(({ done }) => done)).toEqual([true, true]);
});

test("a running clock finishes directly and corrections retain the recorded pair after renames", async ({
  page,
  workspace,
  gramy,
  match,
}) => {
  const backup = tournament(true);
  const { workspace: original }: ReturnType<typeof createBackup> = JSON.parse(backup);
  await workspace.open(backup);
  await gramy.open();
  await match.finishRunningMatch();
  const teams = await TeamEditor.openLiveByKeyboard(page);
  await teams.renameTeam("Sowy", "Wilki");
  await teams.renameTeam("Lisy", "Sarny");
  await teams.save();
  await gramy.openPlan();
  await match.openCorrection("Sowy", "Lisy");
  await match.correctScore(4, 2);
  await workspace.reload();
  await gramy.openPlan();
  await match.expectResult(4, 2);
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.game.teams.map((team) => team.name)).toEqual(["Sarny", "Rysie", "Wilki"]);
  expect(saved.game.matches[0]).toMatchObject({
    a: 2,
    b: 0,
    score: [4, 2],
    teams: [original.game.teams[2], original.game.teams[0]],
  });
  expect(saved.game.matches[1]).toEqual(original.game.matches[1]);
});

test("a historical result without a snapshot labels scores by the fixed team indices", async ({
  workspace,
  gramy,
  match,
}) => {
  await workspace.open(tournament(true, true));
  await gramy.open();
  await gramy.openPlan();
  await match.expectResult(3, 2);
  await match.openCorrection("Sowy", "Lisy");
  await match.correctScore(7, 5);
  await match.expectResult(7, 5);
});

test("a stale finish cannot overwrite a match started in another tab", async ({
  workspace,
  gramy,
  otherGramy,
  match,
}) => {
  await workspace.open(tournament(true));
  await gramy.open();
  await otherGramy.open();
  const pending = await match.requestFinish();
  await otherGramy.followFirstCourt().startClock();
  await otherGramy.pauseByKeyboard();
  await otherGramy.expectPaused();
  await pending.submitDraft();
  await pending.expectConflict();
  await pending.discardAndReload();
  await gramy.expectPaused();
  const { workspace: saved }: ReturnType<typeof createBackup> = JSON.parse(
    await workspace.downloadBackup(),
  );
  expect(saved.game.matches[0]).toMatchObject({ started: true, done: false });
});

test("a failed confirmation leaves the match pending and can be retried once", async ({
  page,
  workspace,
  gramy,
  match,
}) => {
  await workspace.open(tournament(true));
  await gramy.open();
  const pending = await match.requestFinish();
  const before = await revision(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (this.name === "snapshots" && key === "revision") {
        IDBObjectStore.prototype.put = put;
        request.addEventListener("success", () => this.transaction.abort());
      }
      return request;
    };
  });
  await pending.submitDraft();
  await match.expectSaveFailed();
  expect(await revision(page)).toBe(before);
  await pending.confirm();
  await match.expectCompleted();
  expect(await revision(page)).toBe(before + 1);
});
