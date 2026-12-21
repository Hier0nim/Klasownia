import { test as base } from "../../support/browser/journey-test.ts";
import { CykPage } from "./cyk-page.ts";

export const test = base.extend<{
  cyk: CykPage;
  timerClock: {
    advance: (milliseconds: number) => Promise<void>;
    setElapsed: (milliseconds: number) => Promise<void>;
  };
}>({
  cyk: async ({ page }, use) => use(new CykPage(page)),
  timerClock: async ({ context }, use) => {
    const start = Date.UTC(2026, 11, 9);
    await context.clock.install({ time: start - 1_000 });
    await context.clock.pauseAt(start);
    await use({
      advance: (milliseconds) => context.clock.fastForward(milliseconds),
      // Set wall time since the start without firing the periodic timer tick.
      setElapsed: (milliseconds) => context.clock.setSystemTime(start + milliseconds),
    });
  },
});
