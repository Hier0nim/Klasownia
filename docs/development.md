# Development

## Repo map

| Path                                                        | Contents                                            |
| ----------------------------------------------------------- | --------------------------------------------------- |
| [`apps/web/src/app/`](../apps/web/src/app/)                 | Routes, lesson controller, and storage              |
| [`apps/web/src/features/`](../apps/web/src/features/)       | Tool commands, models, views, and styles            |
| [`apps/web/src/ui/`](../apps/web/src/ui/)                   | Shared controls, dialogs, icons, and hints          |
| [`apps/web/src/theme/`](../apps/web/src/theme/)             | CSS tokens and base styles                          |
| [`apps/web/public/`](../apps/web/public/)                   | Static assets and third-party notices               |
| [`apps/web/tests/`](../apps/web/tests/)                     | Node and Playwright tests                           |
| [`apps/api/src/Program.cs`](../apps/api/src/Program.cs)     | API startup and route registration                  |
| [`apps/api/src/Features/`](../apps/api/src/Features/)       | Access, classes, teaching tools and sync            |
| [`apps/api/src/Persistence/`](../apps/api/src/Persistence/) | SQLite, EF Core migrations and row encryption       |
| [`apps/api/tests/`](../apps/api/tests/)                     | xUnit tests by feature, with fixtures in `Support/` |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)   | Checks and production deployment                    |
| [`infra/mikrus/`](../infra/mikrus/)                         | [Host setup and recovery](deployment.md)            |

## Run the web app and API

Run `devenv up` from the repo root. Open <https://localhost:5174> and accept
the certificate for this site only. Use synthetic data and a separate browser
profile per checkout. Browsers keep saves and cookies for `localhost` and
`127.0.0.1` separate.

Vite proxies the API and reloads web changes without the service worker.
Request a new code if `dotnet watch` restarts the API. Restart `devenv up`
after changing dependencies or process settings.

To test pairing, open the same URL in two separate browser profiles on this
computer. Loopback links do not reach another computer or phone. In Moje dane:

1. In the profile with the test data, choose Dodaj urządzenie.
2. In the other profile, choose Połącz z innym urządzeniem, enter the six
   digits and select Poproś o połączenie.
3. Compare the new numbers. Select Połącz in the first profile only if
   they match. Choose whether to share a copy of the test data. Untouched
   examples stay local.

To test email sign-in, open Moje dane, choose Zaloguj się przez e-mail, enter
`teacher@example.invalid` and select Wyślij kod. The API writes a private file
and never contacts Brevo. You need no credentials. In a second terminal, run
`devenv shell` from the repo root and read the newest message:

```sh
cd "$DEVENV_STATE/klasownia/mail"
cat "$(ls -t *.txt | head -1)"
```

The API migrates SQLite at startup. Deleting the database alone leaves the
keyring and browser data intact. For a full reset, back up any saves you need,
stop `devenv up` and delete `$DEVENV_STATE/klasownia` (normally
`.devenv/state/klasownia`). This destroys the database, keys, mail and
certificate. Clear site data, including cookies, in each test profile.

## Run the API

From the repo root in `devenv shell`:

```sh
export DataProtection__KeysPath="$HOME/.local/share/klasownia/keys"
mkdir -p -m 700 "$DataProtection__KeysPath"
export ConnectionStrings__Klasownia="Data Source=$PWD/apps/api/src/klasownia.db"
dotnet run --project apps/api/src
```

The API applies EF Core migrations at startup. If SQLite contains an unknown
migration, startup stops. Choose a new database path for local testing. Do not
delete the existing file or edit its migration history.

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
old keys. The API needs them to decrypt sensitive fields in teaching rows
and look up linked email addresses.

### Sync a workspace

After pairing, read `GET /api/sync/` for the workspace ID, generation and
cursor. `emailLinked` indicates a verified address without disclosing it.
When the cursor is zero, only a device with `canInitialUpload: true` may call
`POST /api/sync/teaching/initial-upload`. The other device waits for the
first upload and cannot restore a backup into the shared workspace. Until
then, commands return `409 workspaceNotInitialized`.

A restore replaces all teaching data. Confirm the current workspace and cursor
before calling `POST /api/sync/teaching/restore`. Both transfers take `deviceId`
in the query. Send `workspaceId`, `generation`, `baseCursor`, `mutationId` and
`documents` in the body. For each
[local entry](../apps/web/src/app/teaching-documents.ts), include `key`,
`version` and `contents`. The API validates the complete save and writes the
rows in one transaction.

Use `GET /api/sync/teaching` with `workspaceId`, `deviceId` and `generation`.
Omit `after` for a full read. Set it to the last applied cursor for changes,
including deletions. Advance that cursor only after saving the entire result.
A command receipt confirms one write, not every change up to its cursor.

### Device and request limits

Set `SyncLimits__Devices` to an integer from 2 to 20 before starting the API.
The default is 20 sessions per workspace. Offline sessions count. First pairing
needs two slots. If the API returns `409 deviceLimitExceeded`, sign out or
revoke a device before connecting another.

The API limits incoming requests, not stored data. A series of edits can make
a save too large for initial upload or restore. Keep the original offline
backup and pending edits. Do not rely on a successful edit as proof that the
whole save will fit in a restore request.

| HTTP 413 code      | What the API measures                        | Fixed limit         |
| ------------------ | -------------------------------------------- | ------------------- |
| `requestTooLarge`  | Command request body                         | 30 MiB + 4096 bytes |
| `requestTooLarge`  | Initial upload or restore body               | 616 MiB             |
| `tokenTooLarge`    | Encoded JSON token in a transfer             | 30 MiB              |
| `entryTooLarge`    | UTF-8 bytes of one decoded `contents` string | 5 MiB               |
| `transferTooLarge` | Sum of decoded `contents` byte lengths       | 100 MiB             |

The API returns `code` and `limitBytes` and rejects the whole request without
changing the workspace or advancing its cursor.

### Sync limits and recovery

The API uses the time it receives a timer command, so offline times are
provisional. Selecting an Ocenomat set changes only the current tab.

Sync rejects combined edits such as creating and selecting a lesson, copying
and selecting a division, or applying timer settings and starting the clock.
Generating a tournament schedule, editing several pupils at once and extending
a running timer also fail without blocking later saves.

Before reloading shared data, export unsent changes in Moje dane. Save or
cancel drafts in other tabs before restoring a backup or signing out.

## Checks

From the repo root in `devenv shell`:

- `npm run check` checks formatting and TypeScript and runs the Node tests.
- `npm run build` builds the offline site in `apps/web/dist`.
- `scripts/check-api.sh` builds, checks formatting and runs the API tests.
- `npm run test:browser` builds and tests the site under `/school/`.
- `scripts/check-sync.sh` tests HTTPS sync on localhost ports 58439 and 58440.

Install browsers with `npx playwright install chromium firefox` or set
`KLASOWNIA_CHROMIUM` and `KLASOWNIA_FIREFOX` to compatible executables.
Run the browser suites separately so their Vite builds do not overlap.

If you have no active Git hooks and `core.hooksPath` is unset, you can opt in
with `git config --local core.hooksPath .githooks`. Linked worktrees share
this setting.

The pre-commit hook checks staged whitespace and formatting. The pre-push
hook runs the web and API checks without browsers. Run `scripts/test-hooks.sh`
after `npm ci` to test the hooks in a disposable worktree.

See the [testing policy](testing.md) for coverage and fixture rules.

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
