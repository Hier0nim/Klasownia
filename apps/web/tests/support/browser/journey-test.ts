import { expect, test as base, type Page } from "@playwright/test";
import { ClassesPage } from "../../classes/browser/classes-page.ts";
import { GramyPage } from "../../gramy/browser/gramy-page.ts";
import { LosikPage } from "../../losik/browser/losik-page.ts";
import { SkladyPage } from "../../sklady/browser/sklady-page.ts";
import { OcenomatPage } from "../../ocenomat/browser/ocenomat-page.ts";
import { WorkspacePage } from "./workspace-page.ts";

export const test = base.extend<{
  workspace: WorkspacePage;
  classes: ClassesPage;
  gramy: GramyPage;
  losik: LosikPage;
  sklady: SkladyPage;
  ocenomat: OcenomatPage;
  checkPageErrors: void;
}>({
  workspace: async ({ page }, use) => use(new WorkspacePage(page)),
  classes: async ({ page }, use) => use(new ClassesPage(page)),
  gramy: async ({ page }, use) => use(new GramyPage(page)),
  losik: async ({ page }, use) => use(new LosikPage(page)),
  sklady: async ({ page }, use) => use(new SkladyPage(page)),
  ocenomat: async ({ page }, use) => use(new OcenomatPage(page)),
  checkPageErrors: [
    async ({ page, context }, use) => {
      const errors: Error[] = [];
      const watch = (tab: Page) => tab.on("pageerror", (error) => errors.push(error));
      watch(page);
      context.on("page", watch);
      try {
        await use();
        expect(errors).toEqual([]);
      } finally {
        context.off("page", watch);
      }
    },
    { auto: true },
  ],
});
