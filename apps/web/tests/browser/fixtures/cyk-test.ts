import { test as base } from "./journey-test.ts";
import { CykPage } from "../pages/cyk-page.ts";

export const test = base.extend<{
  cyk: CykPage;
  otherCyk: CykPage;
  timerClock: {
    resume: () => Promise<void>;
    advance: (milliseconds: number) => Promise<void>;
    setElapsed: (milliseconds: number) => Promise<void>;
  };
}>({
  cyk: async ({ page }, use) => use(new CykPage(page)),
  otherCyk: async ({ context }, use) => {
    const tab = await context.newPage();
    try {
      await use(new CykPage(tab));
    } finally {
      await tab.close();
    }
  },
  // Playwright's clock is shared by all tabs in this browser context.
  timerClock: async ({ context }, use) => {
    const start = Date.UTC(2026, 11, 9);
    await context.clock.install({ time: start - 1_000 });
    await context.clock.pauseAt(start);
    await use({
      resume: () => context.clock.resume(),
      advance: (milliseconds) => context.clock.fastForward(milliseconds),
      // Set wall time since the start without firing the periodic timer tick.
      setElapsed: (milliseconds) => context.clock.setSystemTime(start + milliseconds),
    });
  },
});
