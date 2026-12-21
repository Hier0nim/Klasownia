import { test as base } from "../../support/browser/journey-test.ts";
import { WorkspacePage } from "../../support/browser/workspace-page.ts";

export const test = base.extend<{ otherTab: WorkspacePage }>({
  otherTab: async ({ context }, use) => use(new WorkspacePage(await context.newPage())),
});
