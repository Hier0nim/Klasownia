import { defineConfig } from "@playwright/test";

// Set only for a disposable HTTPS build with a synthetic API and separate browser profiles.
const sync = process.env.KLASOWNIA_SYNC_WEB;
if (sync && !/^https:\/\/(localhost|127\.0\.0\.1):\d+$/.test(sync))
  throw new Error("Expected a local HTTPS origin");
const origin = sync ?? "http://127.0.0.1:4179";
const chromium = process.env.KLASOWNIA_CHROMIUM;
const firefox = process.env.KLASOWNIA_FIREFOX;

export default defineConfig({
  testDir: "./tests/browser",
  retries: 0,
  testMatch: sync ? "**/sync*.spec.ts" : "**/*.spec.ts",
  testIgnore: sync ? [] : ["**/sync*.spec.ts"],
  use: {
    baseURL: origin,
    reducedMotion: "reduce",
    ignoreHTTPSErrors: Boolean(sync),
    trace: sync ? "off" : "retain-on-failure",
    screenshot: sync ? "off" : "only-on-failure",
  },
  webServer: sync
    ? undefined
    : {
        command: "npm run preview -- --host 127.0.0.1 --port 4179 --strictPort --base /school/",
        url: origin + "/school/",
      },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: {
          executablePath: chromium,
          args: sync ? ["--ignore-certificate-errors"] : [],
        },
      },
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
