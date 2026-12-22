import { test } from "./cyk-test.ts";
import { CykPage } from "./cyk-page.ts";

test("a new tab catches up an extended interval and retains a paused rest", async ({
  cyk,
  context,
  timerClock,
  workspace,
}) => {
  const settings = await cyk.open();
  await settings.selectIntervals();
  await settings.setDuration("work", 0, 7);
  await settings.setDuration("rest", 0, 8);
  await settings.draftRounds(2);
  await cyk.start();
  await cyk.addTenSeconds();
  await workspace.downloadBackup();
  await timerClock.setElapsed(20_000);
  const other = new CykPage(await context.newPage());
  await other.open();
  await other.expectRest(1, 2);
  await other.expectReading("00:05");
  await other.pause();
  await other.expectPaused();
  await timerClock.advance(10_000);
  await cyk.expectPaused();
  await cyk.expectReading("00:05");
});
