import { test } from "../../support/browser/journey-test.ts";
import { CykPage } from "./cyk-page.ts";

test("reloading keeps the running timer", async ({ page, workspace }) => {
  const timer = new CykPage(page);
  await timer.open();
  await timer.start();
  await timer.addTenSeconds();
  await workspace.reload();
  await timer.expectRunning();
});
