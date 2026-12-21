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
prove that restore preserves the receiving browser's theme. Remove cases for
deleted behavior and merge cases that fail for the same reason. Choose the
number of tests by the risks they cover.

## Structure Node and xUnit tests

Group cases by behavior and name each for the expected outcome. Arrange the
inputs, call production code and check the result. Keep inputs next to the
assertions. Derive expectations independently: compare copied participant IDs
with the original roster, not the output of the copy helper.

- In `apps/web/tests`, use `node:test` and `node:assert/strict`. Write new
  cases in `*.test.ts`. The same strict checks cover existing `*.test.cts`
  files. Give each row of a table its own named test.
- In `apps/api/tests`, use `[Fact]` for one scenario and `[Theory]` for
  variants of the same rule. Exercise HTTP through `WebApplicationFactory<Program>`.
  Test migrations on fresh and populated temporary SQLite files.

Share fixtures only for repeated setup. Give each test disposable state so it
can run alone or in parallel. Restore globals and clean up even on failure.
Stub only external dependencies. Never use real data, accounts or live services.

## Find a web test

Start in `apps/web/tests/` with the domain that owns the behavior. For
example, [Gramy](../apps/web/tests/gramy/) owns the tournament rules, browser
journeys and court controls. [Participants](../apps/web/tests/participants/)
owns roster and attendance behavior shared by several tools.

- In `unit/`, test rules and malformed input without a database. Use the
  [record builders](../apps/web/tests/support/records.ts) for shared inputs.
- In `storage/`, test feature commands against an isolated database. For
  a backup round trip, populate the source and verify the restored records.
  Put checks on the database itself, such as rollback and subscriptions,
  in [storage/transactions/](../apps/web/tests/storage/transactions/).
- In `browser/`, keep specs beside their page objects, controls and fixtures.
  Use [support/browser/](../apps/web/tests/support/browser/) for setup shared
  across domains.

The [storage fixture](../apps/web/tests/support/storage/store.ts) closes its
handles when the test ends. Call `createTestContext(t)` once and open two
handles on that context to test competing writes. Create a second context
for an independent restore destination.

## Write Playwright specs

Choose the actions, expected outcomes and values in the
[spec](../apps/web/tests/backup/browser/backup.spec.ts). Build inputs without
assertions. Give each page object one method per workflow. Stop partway only
when the scenario checks an intermediate state. Compose pages from controls
such as the [backup dialog](../apps/web/tests/backup/browser/backup-dialog.ts).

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
it and waits for the dialog to close. The spec checks what the teacher sees:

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

From the repo root, run the layer you changed:

```sh
npm run test:unit -w apps/web
npm run test:storage -w apps/web
npm run test:browser -w apps/web
```

See [local checks](development.md#checks) and the
[CI workflow](../.github/workflows/ci.yml).

Wait for observable results, not sleeps or custom polling. Keep retries at
zero. Retain failure traces and screenshots only for the offline build.
Sync traces can expose authentication codes. Give each skip a reason, an
owner and a condition for restoring the test. Never count a skip as a pass.
