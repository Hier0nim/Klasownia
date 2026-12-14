import { expect, test as base, type Page } from "@playwright/test";
import { ClassesPage } from "../pages/classes-page.ts";
import { GramyPage } from "../pages/gramy-page.ts";
import { LosikPage } from "../pages/losik-page.ts";
import { SkladyPage } from "../pages/sklady-page.ts";
import { OcenomatPage } from "../pages/ocenomat-page.ts";
import { WorkspacePage } from "../pages/workspace-page.ts";

export const test = base.extend<{
  workspace: WorkspacePage;
  classes: ClassesPage;
  otherClasses: ClassesPage;
  gramy: GramyPage;
  otherGramy: GramyPage;
  drawFollower: { losik: LosikPage; sklady: SkladyPage; workspace: WorkspacePage };
  losik: LosikPage;
  sklady: SkladyPage;
  ocenomat: OcenomatPage;
  checkPageErrors: void;
}>({
  workspace: async ({ page }, use) => use(new WorkspacePage(page)),
  classes: async ({ page }, use) => use(new ClassesPage(page)),
  otherClasses: async ({ context }, use) => use(new ClassesPage(await context.newPage())),
  gramy: async ({ page }, use) => use(new GramyPage(page)),
  otherGramy: async ({ context }, use) => use(new GramyPage(await context.newPage())),
  drawFollower: async ({ context }, use) => {
    const tab = await context.newPage();
    await use({
      losik: new LosikPage(tab),
      sklady: new SkladyPage(tab),
      workspace: new WorkspacePage(tab),
    });
  },
  losik: async ({ page }, use) => use(new LosikPage(page)),
  sklady: async ({ page }, use) => use(new SkladyPage(page)),
  ocenomat: async ({ page }, use) => use(new OcenomatPage(page)),
  checkPageErrors: [
    async ({ page, context }, use) => {
      const errors: Error[] = [];
      const watch = (tab: Page) => tab.on("pageerror", (error) => errors.push(error));
      watch(page);
      context.on("page", watch);
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});
