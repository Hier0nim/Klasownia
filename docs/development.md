# Development

## Repo map

| Path                                                  | Contents                                   |
| ----------------------------------------------------- | ------------------------------------------ |
| [`apps/web/src/app/`](../apps/web/src/app/)           | Routes, lesson controller, and storage     |
| [`apps/web/src/features/`](../apps/web/src/features/) | Tool commands, models, views, and styles   |
| [`apps/web/src/ui/`](../apps/web/src/ui/)             | Shared controls, dialogs, icons, and hints |
| [`apps/web/src/theme/`](../apps/web/src/theme/)       | CSS tokens and base styles                 |
| [`apps/web/public/`](../apps/web/public/)             | Static assets and third-party notices      |
| [`apps/web/tests/`](../apps/web/tests/)               | Node and Playwright tests                  |

## Checks

From the repo root, run `npm test`, `npm run check`, and `npm run build`.
`npm run check` checks formatting and TypeScript and runs the Node tests.
Run `npm run format` to apply the formatter.
[CI](../.github/workflows/check.yml) runs `check` and `build`.

`npm run test:browser` builds the site and tests it under `/school/` in
Chromium and Firefox. Run `npx playwright install chromium firefox` or set
`KLASOWNIA_CHROMIUM` and `KLASOWNIA_FIREFOX` to compatible browser executables.
