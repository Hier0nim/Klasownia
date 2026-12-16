import { defineConfig } from "@playwright/test";

const origin = "http://127.0.0.1:4179";
const chromium = process.env.KLASOWNIA_CHROMIUM;
const firefox = process.env.KLASOWNIA_FIREFOX;

export default defineConfig({
  testDir: "./tests/browser",
  retries: 0,
  use: {
    baseURL: origin,
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4179 --strictPort --base /school/",
    url: origin + "/school/",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium", launchOptions: { executablePath: chromium } },
    },
    {
      name: "firefox",
      use: {
        browserName: "firefox",
        channel: firefox ? "moz-firefox" : undefined,
        launchOptions: { executablePath: firefox },
      },
    },
  ],
});
