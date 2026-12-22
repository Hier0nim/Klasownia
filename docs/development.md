# Development

## Repo map

| Path                                                        | Contents                                            |
| ----------------------------------------------------------- | --------------------------------------------------- |
| [`apps/web/src/app/`](../apps/web/src/app/)                 | Routes, lesson controller and manual JSON transfer  |
| [`apps/web/src/classroom/`](../apps/web/src/classroom/)     | Classroom records, rules and native backups         |
| [`apps/web/src/storage/`](../apps/web/src/storage/)         | IndexedDB transactions and subscriptions            |
| [`apps/web/src/sync/`](../apps/web/src/sync/)               | Background delivery and the HTTP contract           |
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

Vite proxies the API on the same HTTPS origin and reloads web changes
without the service worker. Only HTTPS localhost builds can use
`VITE_SYNC_API_ORIGIN` to target a separate HTTPS localhost test server.
Restart `devenv up` after changing dependencies or process settings.

The browser saves classroom changes in IndexedDB. Export a JSON backup in
"Moje dane" before clearing site data. Finish editing open forms first.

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
exact HTTPS origin of the web app, such as `https://localhost:5174`. Include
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
Only a device with `canInitialUpload: true` can publish the first snapshot.

**Replacement overwrites shared classroom data.** Export each device's
local copy first. Check the generation and cursor the teacher reviewed before
calling `POST /api/sync/replace`. A successful replacement assigns a fresh
generation UUID. Devices using a previous generation must review their data.

Use `POST /api/sync/write` for ordinary edits. Each batch carries the expected
versions of the records it changes and guards for related reads. Retry with
the same batch ID and exact bytes. The API returns the original receipt.
Gramy sends a `game` record and its original value for an edit. Standalone
`play`, `schedule`, `occupancy` and `score` records travel only in snapshots
and pulls so that populated backups can round-trip.

Use `GET /api/sync/pull` with `workspaceId` and `cursor=0` for a snapshot.
For changes, send the generation and the last fully installed cursor.
Advance that cursor only after saving the entire response, including
deletions. A write receipt can skip changes made by other devices.

Forward WebSocket upgrades for `/api/changes` to the same API instance and
preserve the browser's `Origin` header. The SignalR connection uses the device
cookie. A `changed` notification tells the browser to pull over HTTP. It
contains no classroom data.

One visible tab per workspace listens for notifications. It checks for missed
changes every 20 seconds and pulls again on reconnect. If the socket cannot
connect, the tab checks every 3 seconds. Set `VITE_SYNC_HINTS=false` when
building the web app to use polling alone.

See [storage and recovery](sync.md) for the transaction boundaries and an
isolated rehearsal.

### Device and request limits

Set `SyncLimits__Devices` to an integer from 2 to 20 before starting the API.
The default is 20 sessions per workspace. Offline sessions count. First pairing
needs two slots. If the API returns `409 deviceLimitExceeded`, sign out or
revoke a device before connecting another.

The API returns HTTP 413 for a request over 16 MiB, a game over 7 MiB or
workspace record values totaling over 16 MiB. A score edit includes the
original game and its edited copy. A batch can include up to 50,000 changes
and guards combined. Keep the original export if a replacement exceeds a
limit. Rejection leaves the workspace cursor intact.

## Checks

From the repo root in `devenv shell`:

- `npm run check` checks formatting and TypeScript and runs the Node tests.
- `npm run build` builds the offline site in `apps/web/dist`.
- `scripts/check-api.sh` builds, checks formatting and runs the API tests.
- `scripts/contracts/check.sh` checks the generated HTTP types. Pass `--update`
  after editing the API contract and inspect `apps/web/src/sync/contract.d.ts`.
- `scripts/check-sync.sh` tests HTTPS pairing and delivery on temporary databases.
- `npm run test:browser` builds and tests the site under `/school/`.

Install browsers with `npx playwright install chromium firefox` or set
`KLASOWNIA_CHROMIUM` and `KLASOWNIA_FIREFOX` to compatible executables.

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
