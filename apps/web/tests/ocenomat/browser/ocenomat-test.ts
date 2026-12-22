import { lessonBackup } from "../../support/browser/backup-data.ts";
import { OcenomatPage } from "./ocenomat-page.ts";
import { test as base } from "../../support/browser/journey-test.ts";

export const test = base.extend<{
  board: OcenomatPage;
  lockerBackup: string;
}>({
  lockerBackup: [lessonBackup(), { option: true }],
  board: async ({ workspace, ocenomat, lockerBackup }, use) => {
    await workspace.open(lockerBackup);
    await ocenomat.open();
    await use(ocenomat);
  },
});
