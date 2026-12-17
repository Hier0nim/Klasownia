# Testing Klasownia

Run the checks from the repo root.

## Choose the smallest test that catches the defect

- Use Node for web logic and xUnit for API rules. Cover edge cases here,
  such as copying a roster with two participants who share a name.
- Use integration tests for storage with `fake-indexeddb`, file-backed SQLite,
  migrations, authentication, HTTP contracts and SignalR messages.
- Use Playwright for real browser input, rendering, storage across reloads
  and journeys that span clients. When you move variants to lower levels,
  keep one representative path through the UI.

For a regression, extend a relevant case when possible. Reproduce the failure
before fixing it. After the fix, rerun the focused test, then the relevant suite.

Keep cases that catch distinct failures. Checking an exported backup can't
prove that restore preserves the receiving browser's theme. Don't set quotas.

## Structure Node and xUnit tests

Group cases by behavior and name each for the expected outcome. Arrange the
inputs, call production code and check the result. Keep inputs next to the
assertions. Derive expectations independently: compare copied participant IDs
with the original roster, not the output of the copy helper.

- In `apps/web/tests`, use `node:test` and `node:assert/strict`. Give each
  row of a table of inputs and expected results its own named test. Put
  `*.test.cts` files in `features/` for tool behavior, `storage/` for local
  saves and backups, or `sync/` for shared data. Keep reusable setup beside
  the tests, for example [snapshot.cts](../apps/web/tests/sync/snapshot.cts).
- In `apps/api/tests`, use `[Fact]` for one scenario and `[Theory]` for
  variants of the same rule. Exercise HTTP through `WebApplicationFactory<Program>`.
  Test migrations on fresh and populated temporary SQLite files.

Share fixtures only for repeated setup. Give each test disposable state so it
can run alone or in parallel. Restore globals and clean up even on failure.
Stub only external dependencies. Never use real data, accounts or live services.

## Write Playwright specs

Under `apps/web/tests/browser/`, group files by role:

- [specs/](../apps/web/tests/browser/specs/backup.spec.ts) groups journeys by
  feature. Choose the actions, expected outcomes and values in the spec.
- [pages/](../apps/web/tests/browser/pages/workspace-page.ts) contains typed
  page objects. Give each workflow one method. Stop partway only when the
  scenario checks an intermediate state.
- [components/](../apps/web/tests/browser/components/backup-dialog.ts) contains
  reusable widgets. Scope controls to the widget's root `Locator`. Compose
  pages from widgets instead of sharing a base class.
- [fixtures/](../apps/web/tests/browser/fixtures/backup-test.ts) supplies the
  page objects and test setup.
- [data/](../apps/web/tests/browser/data/backup-data.ts) builds test inputs
  without assertions.

Expose only domain actions and assertion methods. Keep locators private.
Use only Playwright's `expect`. Await locator assertions inside page or
component methods. Assert on returned values in the spec.

Give every component used in browser tests a stable kebab-case `data-testid`.
Locate it only with `getByTestId()`, never by label, role, text or CSS. Scope
controls to their widget root. To distinguish repeated items, filter a named
field by fixture data, not UI copy. Keep personal data and positions out of
test IDs. Never use them for styling.

Check behavior, not wording. Assert visibility, focus, enabled state, counts
and fixture values. Do not assert literal labels or fixed UI copy.

For example, `restoreBackup` selects the file, checks the confirmation, accepts
it and waits for the reload. The spec checks what the teacher sees:

```ts
await workspace.restoreBackup(classBackup("Klasa z kopii"));
await workspace.expectTheme("dark");
await classes.expectClassVisible("Klasa z kopii");
await classes.expectClassAbsent("7B · przykład");
```

## Set up browser journeys

- Use lazy, test-scoped `test.extend` fixtures. Request only what the spec
  needs. Keep API helpers and network controls in typed fixtures.
- Create disposable accounts per test. Give each device its own browser
  context. Use `context.request` so API calls share only that device's cookies.
  Refresh CSRF tokens after identity changes. Use IDs and revisions returned by
  the API. Never forge cookies or edit the running app's database.
- Set up prerequisites through the API, then perform the action under test in
  the UI. After a roster edit, read the saved roster via the API or check it
  on a second device. An outgoing request alone doesn't prove persistence.
- Wrap setup and `await use(...)` in `try/finally` when the fixture owns extra
  contexts or temporary files. Close the contexts and remove the files there.

## Run the checks

[CI](../.github/workflows/check.yml) runs `npm run check` (including Node
tests), `npm run build` and `scripts/check-api.sh` (including xUnit). Run
`npm run test:browser` for the [offline build](development.md#checks) and
`scripts/check-sync.sh` for [HTTPS sync](development.md#rehearse-browser-sync-on-loopback).
Both use Chromium and Firefox.

Wait for observable results, not sleeps or custom polling. Keep retries at
zero. Retain failure traces and screenshots only for the offline build.
Sync traces can expose authentication codes. Give each skip a reason, an
owner and a condition for restoring the test. Never count a skip as a pass.
