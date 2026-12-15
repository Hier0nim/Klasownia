import { expect, type Page } from "@playwright/test";
import { createBackup } from "../../src/app/backup.ts";
import { initialWorkspace } from "../../src/app/storage.ts";
import { cabinet, lessonBackup } from "./data/backup-data.ts";
import { test } from "./fixtures/journey-test.ts";
import { WorkspacePage } from "./pages/workspace-page.ts";

/** Restore current app data for a teacher journey. */
async function seed(page: Page, setup?: (state: ReturnType<typeof initialWorkspace>) => void) {
  await new WorkspacePage(page).open(lessonBackup(setup));
}

test("Ocenomat opens the assigned QR and saves opened doors", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const progress = page.getByText(/^Pozostało skrytek:/);
  await expect(progress).toHaveText("Pozostało skrytek: 1 z 2");
  await page.getByRole("button", { name: "Skrytka 2, zamknięta" }).press("Enter");
  const reveal = page.getByRole("dialog", { name: "Skrytka 2" });
  await expect(reveal.getByText("Dzielenie")).toBeVisible();
  await expect(reveal.getByRole("img", { name: /Kod QR/ })).toBeVisible();
  await expect(reveal.getByRole("link", { name: "Otwórz zadanie" })).toHaveAttribute(
    "href",
    "https://example.org/dzielenie",
  );
  await page.keyboard.press("Escape");
  await expect(reveal).not.toBeVisible();
  await expect(page.getByRole("button", { name: /^Skrytka 2, otwarta/ })).toBeFocused();
  await page.reload();
  await expect(progress).toHaveText("Pozostało skrytek: 0 z 2");
});

test("validates Ocenomat draft fields and preserves edits when leaving is cancelled", async ({
  page,
}) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  await page.locator("#lesson-menu-trigger").click();
  await page.getByRole("button", { name: "Edytuj zestaw", exact: true }).click();
  await page.getByRole("button", { name: "Dodaj zadanie", exact: true }).click();
  const url = page.locator("#url-2");
  await expect(url).toBeFocused();
  await url.fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Zapisz zmiany" }).click();
  await expect(url).toBeFocused();
  await expect(url).toHaveAttribute("aria-invalid", "true");
  await url.fill("example.org/trzecie");
  await page.locator("#editor-back").click();
  await page.getByRole("button", { name: "Anuluj", exact: true }).click();
  await expect(page.locator("#editor-back")).toBeFocused();
  await expect(url).toHaveValue("example.org/trzecie");
  await page.getByRole("button", { name: "Usuń zadanie 3" }).click();
  await page.getByRole("button", { name: "Cofnij", exact: true }).click();
  await expect(url).toHaveValue("example.org/trzecie");
  await url.press("ControlOrMeta+s");
  await page
    .locator("#confirm-dialog")
    .getByRole("button", { name: "Zapisz zmiany", exact: true })
    .click();
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 3 z 3");
});

test("cancelling Ocenomat Back keeps the draft; accepting leaves in one step", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/klasy");
  await expect(page.getByText("7B · przykład")).toBeVisible();
  await page.goto("/school/#/ocenomat");
  const menu = page.locator("#lesson-menu-trigger");
  const edit = page.getByRole("button", { name: "Edytuj zestaw", exact: true });
  const url = page.locator("#url-0");
  await menu.click();
  await edit.click();
  const original = await url.inputValue();
  await url.fill("example.org/nowe-zadanie");
  await url.focus();

  await page.evaluate(() => history.back());
  const confirm = page.locator("#confirm-dialog");
  const discard = confirm.getByRole("button", { name: "Odrzuć zmiany" });
  await expect(discard).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(confirm.getByRole("heading", { name: "Odrzucić zmiany?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/ocenomat$/);
  await expect(url).toBeFocused();
  await expect(url).toHaveValue("example.org/nowe-zadanie");

  await page.evaluate(() => history.back());
  await discard.click();
  await expect(page).toHaveURL(/#\/klasy$/);
  await expect(page.locator("#main")).toBeFocused();
  await page.evaluate(() => history.forward());
  await expect(page).toHaveURL(/#\/ocenomat$/);
  await menu.click();
  await edit.click();
  await expect(url).toHaveValue(original);

  await url.fill("example.org/inne-zadanie");
  const classes = page
    .getByRole("navigation", { name: "Nawigacja" })
    .getByRole("link", { name: "Moje klasy" });
  await classes.click();
  await expect(discard).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(classes).toBeFocused();
  await expect(url).toHaveValue("example.org/inne-zadanie");
  await classes.click();
  await discard.click();
  await expect(page).toHaveURL(/#\/klasy$/);
  await expect(page.locator("#main")).toBeFocused();
});

test("a new locker round clears opened doors only after confirmation", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const progress = page.getByText(/^Pozostało skrytek:/);
  await expect(progress).toHaveText("Pozostało skrytek: 1 z 2");
  const options = page.getByRole("button", { name: "Opcje zestawu" });
  const startRound = page.getByRole("button", { name: "Nowa runda skrytek", exact: true });

  await options.press("Enter");
  await startRound.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Rozpocząć nową rundę skrytek?" });
  await expect(dialog.getByRole("button", { name: "Anuluj" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  await expect(progress).toHaveText("Pozostało skrytek: 1 z 2");

  await options.press("Enter");
  await startRound.press("Enter");
  await dialog.getByRole("button", { name: "Nowa runda skrytek" }).press("Enter");
  await expect(progress).toHaveText("Pozostało skrytek: 2 z 2");
  await expect(page.getByRole("heading", { name: "Ocenomat", exact: true })).toBeFocused();
  await page.reload();
  await expect(progress).toHaveText("Pozostało skrytek: 2 z 2");
});

test("a locker opened in another tab updates without moving keyboard focus", async ({
  page,
  context,
}) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  const door = page.locator('[data-box="closed"]');
  await door.focus();
  await other.locator('[data-box="closed"]').click();
  await expect(other.locator("#reveal-dialog")).toBeVisible();
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 0 z 2");
  await page.bringToFront();
  await expect(door).toBeFocused();
  await expect(page.getByRole("button", { name: "Wczytaj nowszy zapis" })).toHaveCount(0);
});

test("a newer locker save waits for the current QR reveal to close", async ({ page, context }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  const opened = page.locator('[data-box="opened"]');
  await opened.click();
  await expect(page.locator("#reveal-dialog")).toBeVisible();
  await other.locator('[data-box="closed"]').click();
  await expect(other.locator("#reveal-dialog")).toBeVisible();
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 1 z 2");
  await page.bringToFront();
  await page.keyboard.press("Escape");
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 0 z 2");
  await expect(opened).toBeFocused();
});

test("two tabs keep their own set selection and can save different sets", async ({
  page,
  context,
}) => {
  await new WorkspacePage(page).open(
    JSON.stringify(
      createBackup(initialWorkspace(true), {
        ...cabinet,
        machines: [
          ...cabinet.machines,
          { ...cabinet.machines[0], id: "geometry", name: "Geometria" },
        ],
      }),
    ),
  );
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  await other.getByRole("button", { name: /Zestawy.*Ułamki/ }).click();
  await other.getByRole("button", { name: /^Geometria/ }).click();
  await expect(page.getByRole("button", { name: /Zestawy.*Ułamki/ })).toBeVisible();
  await expect(other.getByRole("button", { name: /Zestawy.*Geometria/ })).toBeVisible();
  for (const [tab, name] of [
    [page, "Nowe ułamki"],
    [other, "Nowa geometria"],
  ] as const) {
    await tab.getByRole("button", { name: "Opcje zestawu" }).click();
    await tab.getByRole("button", { name: "Edytuj zestaw", exact: true }).click();
    await tab.locator("#edit-name").fill(name);
  }
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(page.getByRole("button", { name: /Zestawy.*Nowe ułamki/ })).toBeVisible();
  await other.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(other.getByRole("button", { name: /Zestawy.*Nowa geometria/ })).toBeVisible();
  await other.reload();
  await expect(other.getByRole("button", { name: /Zestawy.*Nowa geometria/ })).toBeVisible();
  await other.getByRole("button", { name: /Zestawy.*Nowa geometria/ }).click();
  await expect(other.getByRole("button", { name: "Edytuj zestaw Nowe ułamki" })).toBeVisible();
});

test("a conflicting set stays editable and can load the newer version in the form", async ({
  page,
  context,
}) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  for (const [tab, name] of [
    [other, "Roboczy zestaw"],
    [page, "Zapisany zestaw"],
  ] as const) {
    await tab.getByRole("button", { name: "Opcje zestawu" }).click();
    await tab.getByRole("button", { name: "Edytuj zestaw", exact: true }).click();
    await tab.locator("#edit-name").fill(name);
  }
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(page.getByRole("button", { name: /Zestawy.*Zapisany zestaw/ })).toBeVisible();
  const save = other.getByRole("button", { name: "Zapisz zmiany", exact: true });
  const draft = other.locator("#edit-name");
  await other.bringToFront();
  await save.click();
  await expect(other.locator(".save-bar")).toContainText("Ten zestaw zmienił się w innej karcie.");
  await expect(save).toBeDisabled();
  await draft.fill("Roboczy zestaw 2");
  await draft.press("ControlOrMeta+s");
  await expect(save).toBeDisabled();
  const load = other.getByRole("button", { name: "Wczytaj nowszy zapis" });
  await expect(load).toHaveCount(1);
  await load.click();
  const confirm = other.getByRole("dialog", { name: "Wczytać nowszy zapis?" });
  await confirm.getByRole("button", { name: "Wróć do zmian", exact: true }).click();
  await expect(load).toBeFocused();
  await expect(draft).toHaveValue("Roboczy zestaw 2");

  await load.click();
  await confirm.getByRole("button", { name: "Odrzuć zmiany i wczytaj" }).click();
  await expect(draft).toHaveValue("Zapisany zestaw");
  await expect(save).toBeEnabled();
  await expect(load).toHaveCount(0);
  await draft.fill("Poprawiony zestaw");
  await save.click();
  await expect(other.getByRole("button", { name: /Zestawy.*Poprawiony zestaw/ })).toBeVisible();
});

test("editing from an older board opens the latest set even if the notification was missed", async ({
  page,
  context,
}) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.addInitScript(() => {
    Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined });
    window.addEventListener(
      "focus",
      (event) => {
        if (event.target === window) event.stopImmediatePropagation();
      },
      true,
    );
  });
  await other.goto("/school/#/ocenomat");
  const edit = (tab: Page) => tab.getByRole("button", { name: "Edytuj zestaw", exact: true });

  await page.getByRole("button", { name: "Opcje zestawu" }).click();
  await edit(page).click();
  const link = "https://example.org/nowe-zadanie";
  await page.locator("#url-0").fill(link);
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await page.locator("#confirm-dialog").getByRole("button", { name: "Zapisz zmiany" }).click();
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 2 z 2");
  await expect(other.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 1 z 2");

  await other.getByRole("button", { name: "Opcje zestawu" }).click();
  await edit(other).click();
  await expect(other.locator("#url-0")).toHaveValue(link);
});

test("an idle board picks up a new round without asking to reload", async ({ page, context }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  await other.locator('[data-box="closed"]').focus();

  await page.getByRole("button", { name: "Opcje zestawu" }).click();
  await page.getByRole("button", { name: "Nowa runda skrytek", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Nowa runda skrytek" }).click();

  await expect(other.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 2 z 2");
  await expect(other.getByRole("button", { name: "Wczytaj nowszy zapis" })).toHaveCount(0);
  await other.bringToFront();
  await expect(other.locator("#lesson-title")).toBeFocused();
});

test("returning from the set editor picks up a newer round automatically", async ({
  page,
  context,
}) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const other = await context.newPage();
  await other.goto("/school/#/ocenomat");
  await other.getByRole("button", { name: "Opcje zestawu" }).click();
  await other.getByRole("button", { name: "Edytuj zestaw", exact: true }).click();
  await page.getByRole("button", { name: "Opcje zestawu" }).click();
  await page.getByRole("button", { name: "Nowa runda skrytek", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Nowa runda skrytek", exact: true })
    .click();
  await expect(page.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 2 z 2");
  await other.getByRole("button", { name: "Wróć do skrytek" }).click();
  await expect(other.locator("#lesson-progress")).toHaveText("Pozostało skrytek: 2 z 2");
  await expect(other.getByRole("button", { name: "Wczytaj nowszy zapis" })).toHaveCount(0);
});

test("locker turns keep keyboard focus as queue actions change and render pupil names as text", async ({
  page,
}) => {
  const pupil = "<b>Ala</b>";
  await seed(page, (state) => {
    state.classes[0].students = [
      { id: "pupil", name: pupil },
      { id: "absent", name: "Bartek" },
    ];
  });
  await page.goto("/school/#/ocenomat");
  await page.locator("#lesson-losik").click();
  await page.getByLabel("Lista uczestników").selectOption("class:demo");
  await page.getByLabel("Tryb losowania").selectOption("queue");
  await page.getByText("Obecność", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Bartek" }).uncheck();
  await page.getByRole("button", { name: "Zapisz ustawienia" }).click();
  const draw = page.getByRole("button", { name: "Ułóż kolejkę", exact: true });
  await draw.press("Enter");
  const finish = page.getByRole("button", { name: "Zakończ kolejkę", exact: true });
  await expect(finish).toBeFocused();
  const winner = page.locator("#lesson-picker .draw-winner");
  await expect(winner).toHaveText(pupil);
  await page.keyboard.press("Enter");
  await expect(draw).toBeFocused();
  await expect(winner).toHaveText("Koniec kolejki");
});

test("a locker opening keeps the pupil queue until its set is deleted", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  await page.locator("#lesson-losik").click();
  await page.getByLabel("Lista uczestników").selectOption("class:demo");
  await page.getByLabel("Tryb losowania").selectOption("queue");
  await page.getByRole("button", { name: "Zapisz ustawienia" }).click();
  await page.getByRole("button", { name: "Ułóż kolejkę" }).click();
  await page.getByRole("button", { name: "Skrytka 2, zamknięta" }).click();
  await page
    .getByRole("dialog", { name: "Skrytka 2" })
    .getByRole("button", { name: "Zamknij" })
    .click();
  await page.reload();
  await page.getByRole("button", { name: "Pokaż kolejkę" }).click();
  const queue = page.getByRole("dialog", { name: "Kolejka" });
  await expect(queue.getByRole("listitem")).toHaveCount(22);
  await queue.getByRole("button", { name: "Zamknij" }).click();

  await page.getByRole("button", { name: /Zestawy.*Ułamki/ }).click();
  await page.getByRole("button", { name: "Edytuj zestaw Ułamki" }).click();
  const deleteSet = page.locator("#delete-machine");
  const confirm = page
    .locator("#confirm-dialog")
    .getByRole("button", { name: "Usuń zestaw", exact: true });
  await deleteSet.click();
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(deleteSet).toBeFocused();
  await deleteSet.click();
  await confirm.click();
  await expect(page.getByText("Usunięto zestaw.")).toBeVisible();
  await page.reload();
  const exported: ReturnType<typeof createBackup> = JSON.parse(
    await new WorkspacePage(page).downloadBackup(),
  );
  expect(exported.ocenomat.machines).toEqual([]);
  expect(exported.workspace?.lockerSessions).toEqual({});
  expect(exported.workspace?.classes.map((entry) => entry.name)).toContain("7B · przykład");
});
