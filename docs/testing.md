# Testing Klasownia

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

Apply these conventions to new tests and as you touch `release.spec.ts`.
Keep cases that catch distinct failures. Checking an exported backup can't
prove that restore preserves the receiving browser's theme. Don't set quotas.

## Structure Node and xUnit tests

Group cases by behavior and name each for the expected outcome. Arrange the
inputs, call production code and check the result. Keep inputs next to the
assertions. Derive expectations independently: compare copied participant IDs
with the original roster, not the output of the copy helper.

- In `apps/web/tests`, use `node:test` and `node:assert/strict`. Give each
  row of a table of inputs and expected results its own named test.
- In `apps/api/tests`, use `[Fact]` for one scenario and `[Theory]` for
  variants of the same rule. Exercise HTTP through `WebApplicationFactory<Program>`.
  Test migrations on fresh and populated temporary SQLite files.

Share fixtures only for repeated setup. Give each test disposable state so it
can run alone or in parallel. Restore globals and clean up even on failure.
Stub only external dependencies. Never use real data, accounts or live services.

## Write Playwright specs

- Group specs by feature. Keep the scenario and expected outcomes in the spec.
  Use only Playwright's `expect`. Await locator assertions in the spec. For a
  completed API response, assert on values, such as `expect(saved.name).toBe("8A")`.
- Put navigation and workflow actions in typed page objects. Compose them with
  component objects for reusable widgets. Scope each component's controls to
  its root `Locator`. Avoid shared base classes.
- Expose locators for assertions. Keep selectors out of specs. Prefer roles
  and accessible names or labels. Use `getByTestId()` for stable hooks.

For example, the classes page opens the editor. The dialog owns its fields.
The fixture supplies the page, and the spec checks the result.

```ts
import { expect, test as base, type Locator, type Page } from "@playwright/test";

class ClassDialog {
  constructor(private readonly root: Locator) {}

  async save(name: string, students: string[]) {
    await this.root.getByLabel("Nazwa klasy").fill(name);
    await this.root.getByLabel("Imiona").fill(students.join("\n"));
    await this.root.getByRole("button", { name: "Zapisz klasę" }).click();
  }
}

class ClassesPage {
  constructor(private readonly page: Page) {}

  async openEditor() {
    await this.page.goto("/school/#/klasy");
    await this.page.getByRole("button", { name: "Dodaj klasę" }).click();
    return new ClassDialog(this.page.getByRole("dialog"));
  }

  options(name: string) {
    return this.page.getByRole("button", { name: `Opcje klasy: ${name}`, exact: true });
  }
}

const test = base.extend<{ classes: ClassesPage }>({
  classes: async ({ page }, use) => use(new ClassesPage(page)),
});

test("a new class appears in the class list", async ({ classes }) => {
  const editor = await classes.openEditor();
  await editor.save("8A", ["Ala", "Bartek"]);
  await expect(classes.options("8A")).toBeVisible();
});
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
`npm run test:browser` manually for Chromium and Firefox. See the
[local setup](development.md#checks).

Wait for observable results, not sleeps or custom polling. Keep retries at
zero. Retain failure traces and screenshots. Give each skip a reason, an owner
and a condition for restoring the test. Never count a skip as a pass.
