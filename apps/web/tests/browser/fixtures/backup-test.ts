import { test as base } from "./journey-test.ts";
import { WorkspacePage } from "../pages/workspace-page.ts";

export const test = base.extend<{ otherTab: WorkspacePage }>({
  otherTab: async ({ context }, use) => use(new WorkspacePage(await context.newPage())),
});
