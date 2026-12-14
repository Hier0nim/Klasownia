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
| [`apps/api/src/`](../apps/api/src/)                   | ASP.NET Core Minimal API                   |
| [`apps/api/tests/`](../apps/api/tests/)               | xUnit v3 API tests                         |

## Run the API

Use the .NET 10 SDK from `global.json` or enter `devenv shell` for both
.NET and Node 24. From the repo root, choose a writable SQLite file:

```sh
export ConnectionStrings__Klasownia="Data Source=$PWD/apps/api/src/klasownia.db"
dotnet run --project apps/api/src
```

The API applies EF Core migrations and enables SQLite WAL mode before it
accepts requests. Startup fails if the connection string is missing or either
step fails. Request `/api/health` at the URL the API prints. It should return
`Healthy` when the API can query the workspace table.

## Checks

From the repo root, run `npm test`, `npm run check`, and `npm run build`.
`npm run check` checks formatting and TypeScript and runs the Node tests.
Run `npm run format` to apply the formatter.

Run `scripts/check-api.sh` from the root to restore local tools and packages,
build with warnings as errors, verify C# formatting and run the API tests.

`npm run test:browser` builds the site and tests it under `/school/` in
Chromium and Firefox. Run `npx playwright install chromium firefox` or set
`KLASOWNIA_CHROMIUM` and `KLASOWNIA_FIREFOX` to compatible browser executables.

If you have no active Git hooks and `core.hooksPath` is unset, you can opt in
with `git config --local core.hooksPath .githooks`. Linked worktrees share
this setting.

The pre-commit hook checks staged changes for whitespace and formatting errors.
The pre-push hook and [CI](../.github/workflows/check.yml) run `npm run check`,
`npm run build` and `scripts/check-api.sh`. Run `scripts/test-hooks.sh` after
`npm ci` to test the hooks in a disposable worktree.

## Commits and pull requests

Keep each commit and PR focused. Separate formatting from behavior changes.
Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)
for commit subjects and PR titles: `type(scope): imperative summary`. Omit the
scope if it adds no detail. Mark breaking changes with `!` before the colon
and explain the migration in a `BREAKING CHANGE:` footer.

Example commit: `fix(backup): exclude the local theme from exports`

Use these PR headings. Link the issue when available and report actual check
results and gaps. For example:

```markdown
fix(backup): preserve the browser theme on restore

## Why

Restoring a class backup changes the teacher's theme on another computer.

## What changed

Exports omit the theme. Restore ignores it in older backups.

## Verification

`npm test` passed. I restored a populated backup in Chromium and the theme
stayed unchanged. I did not test Firefox.
```

## Deploy to Cytrus

1. In GitHub's `production` environment, set `CYTRUS_FTPS_USERNAME` and
   `CYTRUS_FTPS_PASSWORD` for the `/cytrus/klasownia` FTP account.
2. Run [Deploy to Cytrus](../.github/workflows/deploy.yml) from `main`.
3. Open [Klasownia](https://klasownia.pl/#/cyk) to check the deployment.

GitHub keeps the build for 14 days. The upload replaces `index.html` last. If
Cytrus refuses the rename, the current `index.html` stays in place.
