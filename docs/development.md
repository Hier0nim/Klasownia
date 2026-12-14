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

If you have no active Git hooks and `core.hooksPath` is unset, you can opt in
with `git config --local core.hooksPath .githooks`. Linked worktrees share
this setting.

The pre-commit hook checks staged changes for whitespace and formatting errors.
The pre-push hook runs `npm run check` and `npm run build` in the current
worktree. CI remains authoritative.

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
