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

From the repo root in `devenv shell`:

```sh
export DataProtection__KeysPath="$HOME/.local/share/klasownia/keys"
mkdir -p -m 700 "$DataProtection__KeysPath"
export ConnectionStrings__Klasownia="Data Source=$PWD/apps/api/src/klasownia.db"
dotnet run --project apps/api/src
```

`/api/health` should return `Healthy`.

The API requires HTTPS for device requests. If a proxy terminates TLS, set
`KnownProxy` to its IP address. The API trusts only that proxy for the scheme
(`X-Forwarded-Proto`) and client IP (`X-Forwarded-For`) used for rate limits.

`WebOrigin` defaults to `https://klasownia.pl`. For local tests, set it to the
exact HTTPS origin of the web app, such as `https://localhost:5173`. Include
credentials on requests to the API. Fetch `GET /api/auth/csrf` before writing
and after each identity change. Send the returned `token` in `X-CSRF-Token`.

Email sign-in and linking require `Brevo__ApiKey` and `Brevo__SenderEmail`.
Use a verified sender address. Without these settings, the API returns HTTP 503
for code requests. The API tests replace the Brevo transport and send no email.

Keep the key folder private. Back it up separately from the database, including
old keys. The API needs them to open encrypted documents and look up linked
email addresses.

### Configure sync limits

Set these optional environment variables before starting the API. Values must
be whole numbers in the listed ranges. The API rejects invalid settings at
startup. The maximum is also the default.

| Variable                     | Minimum | Maximum                   |
| ---------------------------- | ------- | ------------------------- |
| `SyncLimits__WorkspaceBytes` | 1       | 104857600 (100 MiB)       |
| `SyncLimits__DocumentBytes`  | 1       | 5242880 (5 MiB)           |
| `SyncLimits__Devices`        | 2       | 20 sessions per workspace |

The document limit cannot exceed the workspace limit. The API counts UTF-8
bytes of each decoded `contents` string, including whitespace. It checks each
new or replaced document and the sum of all live documents after the whole
batch, initial upload or restore. Deleted rows and receipts do not count.

Lowering limits leaves existing data and sessions intact. A new write must
fit the workspace limit even if it reduces usage. A matching retry can still
return its original receipt under the usual generation and history rules.
For requests within the fixed safety limits, the API reports revision conflicts,
a changed restore head or a nonpristine workspace before configured size errors.

- HTTP 413 returns `code` and `limitBytes`. Reduce the document
  (`documentTooLarge`) or the total live data (`workspaceTooLarge`). The API
  rejects the whole write without advancing the cursor. Keep pending edits.
- Wire limits stay fixed so the API can read retries. `requestTooLarge` caps
  a mutation at 30 MiB plus 4096 bytes and a full transfer at 616 MiB.
  `tokenTooLarge` caps a full transfer's encoded JSON token at 30 MiB.
- HTTP 409 with `code: deviceLimitExceeded` and `limit` means another session
  would exceed the limit. Sessions count even while offline. First pairing
  needs two slots. Sign out or revoke a device before connecting another.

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
