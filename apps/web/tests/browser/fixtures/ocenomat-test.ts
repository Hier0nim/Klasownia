import { lessonBackup } from "../data/backup-data.ts";
import { OcenomatPage } from "../pages/ocenomat-page.ts";
import { test as base } from "./journey-test.ts";

export const test = base.extend<{
  board: OcenomatPage;
  otherBoard: OcenomatPage;
  missNotifications: boolean;
  lockerBackup: string;
}>({
  lockerBackup: [lessonBackup(), { option: true }],
  missNotifications: [false, { option: true }],
  board: async ({ workspace, ocenomat, lockerBackup }, use) => {
    await workspace.open(lockerBackup);
    await ocenomat.open();
    await use(ocenomat);
  },
  // Depend on board so the restore finishes before this tab reads the same save.
  otherBoard: async ({ context, board, missNotifications }, use) => {
    const tab = await context.newPage();
    try {
      if (missNotifications) {
        // Miss the broadcast and the focus recheck, but keep the shared saved data.
        await tab.addInitScript(() => {
          Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined });
          window.addEventListener(
            "focus",
            (event) => {
              if (event.target === window) event.stopImmediatePropagation();
            },
            true,
          );
        });
      }
      const other = new OcenomatPage(tab);
      await other.open();
      await use(other);
    } finally {
      await tab.close();
    }
  },
});
