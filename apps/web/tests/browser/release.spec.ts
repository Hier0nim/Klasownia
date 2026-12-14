import { readFile } from "node:fs/promises";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { createBackup } from "../../src/app/backup.ts";
import { databaseName } from "../../src/app/indexed-storage.ts";
import { initialWorkspace } from "../../src/app/storage.ts";

const cabinet = {
  activeId: "fractions",
  machines: [
    {
      id: "fractions",
      name: "Ułamki",
      color: 1,
      demo: false,
      tasks: [
        { id: "add", title: "Dodawanie", url: "https://example.org/dodawanie" },
        { id: "divide", title: "Dzielenie", url: "https://example.org/dzielenie" },
      ],
      round: {
        number: 3,
        boxes: [
          { id: "opened", taskId: "add", opened: true },
          { id: "closed", taskId: "divide", opened: false },
        ],
      },
    },
  ],
};

/** Restore current app data for a teacher journey. */
async function seed(page: Page, setup?: (state: ReturnType<typeof initialWorkspace>) => void) {
  const state = initialWorkspace(true);
  const entry = state.classes[0];
  const roster = { classId: entry.id, label: entry.name, students: entry.students, excluded: [] };
  state.sources = { sklady: roster, losik: roster };
  setup?.(state);
  await page.goto("/school/");
  await upload(page, JSON.stringify(createBackup(state, cabinet)));
}

/** Restore a serialized backup through the shared dialog. */
async function upload(page: Page, contents: string) {
  await page.getByRole("button", { name: "Kopia zapasowa" }).click();
  await page.locator("dialog[open] input[type=file]").setInputFiles({
    name: "kopia.json",
    mimeType: "application/json",
    buffer: Buffer.from(contents),
  });
  await expect(page.getByRole("heading", { name: "Wczytać kopię?" })).toBeVisible();
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    page.getByRole("button", { name: "Wczytaj kopię", exact: true }).click(),
  ]);
}

/** Read the file saved by a button in the open backup dialog. */
async function downloadContents(page: Page, label = "Pobierz kopię") {
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: label, exact: true }).click(),
  ]);
  return readFile(await backup.path(), "utf8");
}

/** Save a class through its native form. @param page Active tab. @param name Class name. */
async function addClass(page: Page, name: string) {
  await page.getByRole("button", { name: "Dodaj klasę" }).click();
  await page.getByLabel("Nazwa klasy").fill(name);
  await page.getByLabel("Imiona").fill("Ala\nBartek");
  await page.getByRole("button", { name: "Zapisz klasę" }).click();
  await expect(page.locator("#dialog")).not.toBeVisible();
}

/** Replace a native number using keyboard input. @param field Number field. @param digit New single digit. */
async function enterDigit(field: ReturnType<Page["locator"]>, digit: string) {
  await field.press("ControlOrMeta+a");
  await field.press(digit);
  await expect(field).toHaveValue(digit);
}

const test = base.extend<{ checkPageErrors: void }>({
  checkPageErrors: [
    async ({ page, context }, use) => {
      const errors: Error[] = [];
      const watch = (tab: Page) => tab.on("pageerror", (error) => errors.push(error));
      watch(page);
      context.on("page", watch);
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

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

test("a full backup restores classes and lockers without changing the browser theme", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/school/#/klasy");
  const other = await context.newPage();
  await other.goto("/school/");
  await page.getByRole("button", { name: "Włącz ciemny motyw" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(other.locator("html")).toHaveAttribute("data-theme", "dark");
  const replacement = initialWorkspace(false);
  replacement.classes = [
    { id: "restored", name: "Klasa z kopii", students: [{ id: "ala", name: "Ala" }] },
  ];
  await upload(page, JSON.stringify(createBackup(replacement, cabinet)));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("Klasa z kopii", { exact: true })).toBeVisible();
  await expect(page.getByText("7B · przykład")).toHaveCount(0);
  await page.goto("/school/#/ocenomat");
  await expect(page.getByText("Pozostało skrytek: 1 z 2")).toBeVisible();
});

test("manages a class by keyboard and keeps its lesson after deletion", async ({ page }) => {
  await page.goto("/school/#/klasy");
  await addClass(page, "8A");
  const add = page.getByRole("button", { name: "Dodaj klasę" });
  await expect(add).toBeFocused();
  await page.getByRole("button", { name: "Opcje klasy: 8A" }).press("Enter");
  await page.getByRole("button", { name: "Edytuj klasę" }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Nazwa klasy")).toBeFocused();
  await dialog.getByLabel("Nazwa klasy").fill("8B");
  await dialog.getByLabel("Imiona").fill("Ada\nBartek");
  await dialog.getByRole("button", { name: "Zapisz zmiany" }).press("Enter");
  const options = page.getByRole("button", { name: "Opcje klasy: 8B" });
  await expect(options).toBeFocused();

  const launch = page.getByRole("button", { name: "Otwórz Losik dla klasy 8B" });
  await launch.press("Enter");
  await expect(page.getByText("Obecni: 2 z 2")).toBeVisible();
  await page.goto("/school/#/klasy");
  await launch.press("Enter");
  await expect(dialog.getByRole("heading", { name: "Losowania", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/school/#/klasy");
  await options.press("Enter");
  const archive = page.getByRole("button", { name: "Archiwizuj klasę" });
  await archive.press("Enter");
  await expect(add).toBeFocused();
  const details = page.getByRole("button", { name: "8B 2 osoby" });
  await details.press("Enter");
  await expect(dialog.getByText("Ada", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();
  await page.getByRole("button", { name: "Przywróć klasę 8B" }).press("Enter");
  await expect(add).toBeFocused();

  await options.press("Enter");
  await archive.press("Enter");
  await page.getByRole("button", { name: "Usuń", exact: true }).press("Enter");
  await dialog.getByRole("button", { name: "Usuń klasę" }).press("Enter");
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("main")).toBeFocused();

  await page.goto("/school/#/losik");
  await expect(page.getByText("Obecni: 2 z 2")).toBeVisible();
});

test("sends a drawn division from Składy to a new Gramy draft", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/sklady");
  const groupCount = page.locator("#group-count");
  await enterDigit(groupCount, "3");
  await expect(page.locator("#group-summary")).toHaveText("Grup: 3 · Osób w grupie: 7–8");
  await expect(groupCount).toBeFocused();
  await page.locator("#group-form button[type=submit]").click();
  await expect(page.locator(".team-card")).toHaveCount(3);
  const editor = page.getByRole("button", { name: "Edytuj składy", exact: true });
  await editor.click();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "Zagraj tymi składami" }).click();
  await expect(page).toHaveURL(/#\/gramy$/);
  await expect(page.locator(".team-label")).toHaveCount(3);
  const name = page.getByLabel("Nazwa rozgrywek");
  await name.fill("");
  await name.pressSequentially(" Piłka 7B");
  await expect(name).toHaveValue(" Piłka 7B");
  await expect(page.getByRole("button", { name: "Rozgrywki Piłka 7B" })).toBeVisible();
});

test("keeps score controls focused at expiry and saves the corrected score", async ({ page }) => {
  await page.clock.install();
  await seed(page, (state) => {
    state.game.teams = ["Sowy", "Lisy", "Wilki"].map((name) => ({ name, members: [] }));
  });
  await page.goto("/school/#/gramy");
  await page.getByRole("button", { name: "Rozpocznij grę" }).click();
  const chooser = page.locator("#court-match-picker-1");
  await chooser.click();
  await expect(page.getByLabel("Mecz", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chooser).toBeFocused();
  await chooser.click();
  await page.getByRole("dialog").getByRole("button", { name: "Zmień mecz", exact: true }).click();
  await expect(chooser).toBeFocused();
  await page.locator("#court-clock-1").click();
  const pauseGame = page.locator("#game-pause-toggle");
  await pauseGame.press("Enter");
  await expect(pauseGame).toHaveText("Wznów grę");
  await pauseGame.press("Enter");
  await expect(page.locator("#court-clock-1")).toHaveText("Wstrzymaj");
  const score = page
    .locator("#court-1")
    .getByRole("button", { name: /^Dodaj punkt:/ })
    .first();
  await score.focus();
  await page.keyboard.press("Enter");
  await expect(score).toBeFocused();
  await expect(page.locator("#court-1 .court-tally").first()).toHaveText("1");
  await page.clock.fastForward(5 * 60_000);
  await expect(page.locator("#court-1").getByRole("status")).toHaveText("Czas minął");
  await expect(score).toBeFocused();
  const planSummary = page.locator("#game-plan > summary");
  await planSummary.click();
  await page.getByRole("button", { name: "Zakończ mecz" }).click();
  await expect(page.locator("#game-plan")).toHaveAttribute("open", "");
  const correct = page.getByRole("button", { name: "Popraw wynik" });
  await correct.click();
  const homeScore = page.locator("#home-score");
  const saveScore = page.getByRole("button", { name: "Zapisz wynik" });
  await homeScore.fill("10000000000000000");
  await saveScore.click();
  await expect(homeScore).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Popraw wynik" })).toBeVisible();
  await enterDigit(homeScore, "4");
  await saveScore.click();
  await expect(correct).toBeFocused();
  await expect(page.locator("#game-plan .chip").first()).toHaveText("4 : 0");

  await page.reload();
  await planSummary.click();
  await expect(page.locator("#game-plan .chip").first()).toHaveText("4 : 0");
});

test("returns Składy teams to the same class-linked Gramy draft and reloads them", async ({
  page,
}) => {
  await seed(page, (state) => {
    delete state.sources.sklady;
  });
  await page.goto("/school/#/gramy");
  const name = page.getByLabel("Nazwa rozgrywek", { exact: true });
  await name.fill("Siatkówka 7B");
  await page.getByLabel("Klasa", { exact: true }).selectOption("demo");
  await page.getByRole("button", { name: "Przejdź do Składów", exact: true }).click();
  await expect(page).toHaveURL(/#\/sklady$/);
  await expect(page.getByText("Obecni: 22 z 22", { exact: true })).toBeVisible();
  await enterDigit(page.locator("#group-count"), "3");
  await page.locator("#group-form button[type=submit]").click();
  await page.getByRole("button", { name: "Użyj tych drużyn", exact: true }).click();
  await expect(page).toHaveURL(/#\/gramy$/);
  await expect(name).toHaveValue("Siatkówka 7B");
  await expect(page.locator(".team-label")).toHaveCount(3);
  await page.reload();
  await expect(name).toHaveValue("Siatkówka 7B");
  await expect(page.getByLabel("Klasa", { exact: true })).toHaveValue("demo");
  await expect(page.locator(".team-label")).toHaveCount(3);
  await page.getByRole("button", { name: "Rozgrywki Siatkówka 7B", exact: true }).click();
  await expect(page.locator(".lesson-list .lesson-row")).toHaveCount(1);
});

test("a stale roster form keeps its text until the teacher chooses to reload", async ({
  context,
  page,
}) => {
  await page.goto("/school/#/sklady");
  await page.getByRole("button", { name: "Wklej listę", exact: true }).click();
  const names = page.getByLabel("Imiona", { exact: true });
  await names.fill("Ala\nBartek");
  const other = await secondTab(context);
  await addClass(other, "Nowszy zapis");
  await page.bringToFront();
  const save = page.getByRole("button", { name: "Użyj listy", exact: true });
  await save.click();
  await expect(page.locator("#dialog .dialog-actions")).toContainText("Nie zapisano zmian.");
  await expect(save).toBeDisabled();
  await expect(names).toHaveValue("Ala\nBartek");
  await page.getByRole("button", { name: "Wczytaj nowszy zapis", exact: true }).click();
  await page.getByRole("button", { name: "Wróć do zmian", exact: true }).click();
  await expect(names).toHaveValue("Ala\nBartek");
  await page.getByRole("button", { name: "Wczytaj nowszy zapis", exact: true }).click();
  await page.getByRole("button", { name: "Odrzuć zmiany i wczytaj", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByLabel("Wybierz klasę", { exact: true }).locator("option").filter({
      hasText: "Nowszy zapis",
    }),
  ).toHaveCount(1);
});

test("Losik and Składy follow saved results and keep their controls usable", async ({
  context,
  page,
}) => {
  await seed(page);
  for (const [tool, action, result] of [
    ["losik", "Losuj", ".draw-name"],
    ["sklady", "Losuj składy", ".team-card"],
  ] as const) {
    await page.goto(`/school/#/${tool}`);
    const other = await context.newPage();
    await other.goto(`/school/#/${tool}`);
    await expect(other.locator(result)).toHaveCount(0);
    await page.getByRole("button", { name: action, exact: true }).click();
    await expect(other.locator(result).first()).toBeVisible();
    await expect(other.getByRole("button", { name: "Wczytaj nowszy zapis" })).toHaveCount(0);
    await other.close();
  }
});

test("Cyk follows running clocks but keeps unapplied settings until they are discarded", async ({
  page,
  context,
}) => {
  await page.goto("/school/#/cyk");
  const other = await context.newPage();
  await other.goto("/school/#/cyk");
  await page.getByRole("button", { name: "30 s", exact: true }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const pause = other.getByRole("button", { name: "Wstrzymaj", exact: true });
  await expect(pause).toBeVisible();
  const seconds = other.locator("#workSeconds");
  await other.bringToFront();
  await enterDigit(seconds, "5");
  await page.getByRole("button", { name: "Wstrzymaj", exact: true }).click();
  const load = other.getByRole("button", { name: "Wczytaj nowszy zapis", exact: true });
  await expect(load).toBeVisible();
  await expect(seconds).toHaveValue("5");
  await load.click();
  await other.getByRole("button", { name: "Odrzuć zmiany i wczytaj", exact: true }).click();
  await expect(seconds).toHaveValue("30");
  await expect(pause).toHaveCount(0);
  await expect(load).toHaveCount(0);
  await other.getByRole("button", { name: "Dodaj 10 sekund", exact: true }).click();
  await expect(page.getByRole("timer")).toHaveText(await other.getByRole("timer").innerText());
});

test("two tabs reaching the same timer deadline do not create an unsaved draft", async ({
  page,
  context,
}) => {
  const time = Date.UTC(2026, 11, 9);
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.clock.install({ time });
    await tab.clock.pauseAt(time + 1_000);
    await tab.goto("/school/#/cyk");
  }
  await page.getByRole("button", { name: "30 s", exact: true }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(other.getByRole("button", { name: "Wstrzymaj", exact: true })).toBeVisible();
  await Promise.all([page.clock.fastForward(31_000), other.clock.fastForward(31_000)]);
  for (const tab of [page, other]) {
    await expect(tab.getByText("Czas minął", { exact: true })).toBeVisible();
    await expect(tab.getByRole("button", { name: "Wczytaj nowszy zapis" })).toHaveCount(0);
    await expect(tab.locator("#local-label")).not.toContainText("Inna karta");
  }
  await page.getByRole("button", { name: "Od początku", exact: true }).click();
  await expect(other.getByRole("button", { name: "Start", exact: true })).toBeVisible();
});

test("Gramy follows a live score and the follower can save the next point", async ({
  page,
  context,
}) => {
  await seed(page, (state) => {
    state.game.teams = ["Sowy", "Lisy", "Wilki"].map((name) => ({ name, members: [] }));
  });
  await page.goto("/school/#/gramy");
  const other = await context.newPage();
  await other.goto("/school/#/gramy");
  await page.getByRole("button", { name: "Rozpocznij grę" }).click();
  const score = (tab: Page) =>
    tab
      .locator("#court-1")
      .getByRole("button", { name: /^Dodaj punkt:/ })
      .first();
  const tally = (tab: Page) => tab.locator("#court-1 .court-tally").first();
  await score(other).focus();
  await score(page).click();
  await expect(tally(other)).toHaveText("1");
  await expect(score(other)).toBeFocused();
  await score(other).press("Enter");
  await expect(tally(page)).toHaveText("2");
});

test("saving a reusable class keeps the drawn lesson intact until roster refresh", async ({
  page,
}) => {
  await page.goto("/school/#/sklady");
  await page.getByRole("button", { name: "Wklej listę", exact: true }).click();
  await page.getByLabel("Imiona", { exact: true }).fill("Ala\nBartek\nCelina");
  await page.getByRole("button", { name: "Użyj listy", exact: true }).click();
  await page.locator("#group-form button[type=submit]").click();
  const teams = page.locator(".team-card");
  await expect(teams).toHaveCount(3);
  const before = await teams.allTextContents();
  await page.locator("#participants-sklady > summary").click();
  await page.getByRole("button", { name: "Zapisz jako klasę", exact: true }).click();
  await page.getByLabel("Nazwa klasy", { exact: true }).fill("Klasa 8A");
  await page.getByLabel("Imiona", { exact: true }).fill("Alicja\nBartek\nDaniel");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Zapisz jako klasę", exact: true })
    .click();
  const refresh = page.getByRole("button", { name: "Odśwież listę klasy", exact: true });
  await expect(refresh).toBeVisible();
  expect(await teams.allTextContents()).toEqual(before);

  await page.getByRole("button", { name: "Kopia zapasowa" }).click();
  const { workspace }: ReturnType<typeof createBackup> = JSON.parse(await downloadContents(page));
  const lesson = workspace?.sources.sklady;
  const saved = workspace?.classes.find((entry) => entry.name === "Klasa 8A");
  expect(lesson?.classId).toBe(saved?.id);
  expect(lesson?.students.map((student) => student.name)).toEqual(["Ala", "Bartek", "Celina"]);
  expect(saved?.students.map((student) => student.name)).toEqual(["Alicja", "Bartek", "Daniel"]);
  expect(saved?.students.map((student) => student.id)).toEqual(
    lesson?.students.map((student) => student.id),
  );

  await page.getByRole("button", { name: "Zamknij", exact: true }).click();
  await refresh.click();
  await expect(teams.getByText("Alicja", { exact: true })).toBeVisible();
  await expect(teams.getByText("Daniel", { exact: true })).toBeVisible();
  await expect(refresh).toHaveCount(0);
});

test("removing an empty team keeps pending fields on the surviving teams", async ({ page }) => {
  await page.goto("/school/#/gramy");
  await page.getByRole("button", { name: "Dodaj drużyny", exact: true }).click();
  await page.getByRole("button", { name: "Dodaj drużynę", exact: true }).click();
  await page.getByLabel("Nazwa drużyny 3", { exact: true }).fill("Niebiescy");
  await page
    .getByRole("button", { name: "Dodaj osobę do drużyny: Drużyna 2", exact: true })
    .click();
  const guest = page.getByLabel("Imię gościa: Drużyna 2", { exact: true });
  await guest.fill("Ada");

  const cards = page.locator(".team-editor-card");
  await cards
    .filter({ has: page.getByRole("heading", { name: "Drużyna 1", exact: true }) })
    .getByRole("button", { name: "Usuń drużynę", exact: true })
    .click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByLabel("Nazwa drużyny 2", { exact: true })).toHaveValue("Niebiescy");
  await expect(guest).toHaveValue("Ada");
  await page.getByRole("button", { name: "Zapisz drużyny", exact: true }).click();
  await page.getByRole("button", { name: "Edytuj drużyny", exact: true }).click();
  await expect(cards.getByRole("heading", { name: "Niebiescy", exact: true })).toBeVisible();
  await expect(
    cards
      .filter({ has: page.getByRole("heading", { name: "Drużyna 2", exact: true }) })
      .getByRole("button", { name: "Ada", exact: true }),
  ).toBeVisible();
});

test("a conflicting team editor preserves its draft and reopens with saved teams", async ({
  page,
  context,
}) => {
  await seed(page, (state) => {
    state.game.teams = ["Sowy", "Lisy"].map((name) => ({ name, members: [] }));
  });
  await page.goto("/school/#/gramy");
  const other = await context.newPage();
  await other.goto("/school/#/gramy");
  for (const [tab, name] of [
    [other, "Robocza drużyna"],
    [page, "Nowe Sowy"],
  ] as const) {
    await tab.getByRole("button", { name: "Edytuj drużyny", exact: true }).click();
    await tab.getByRole("button", { name: "Dodaj drużynę", exact: true }).click();
    await tab.getByLabel("Nazwa drużyny 3", { exact: true }).fill(name);
  }
  await page.getByRole("button", { name: "Zapisz drużyny", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const save = other.getByRole("button", { name: "Zapisz drużyny", exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(other.getByLabel("Nazwa drużyny 3", { exact: true })).toHaveValue("Robocza drużyna");
  await other.getByRole("button", { name: "Wczytaj nowszy zapis", exact: true }).click();
  await other.getByRole("button", { name: "Odrzuć zmiany i wczytaj", exact: true }).click();
  await expect(other.getByRole("heading", { name: "Nowe Sowy", exact: true })).toBeVisible();
  await expect(save).toBeEnabled();
});

test("keeps pending Cyk fields across expiry and offers the same reset action in confirmation", async ({
  page,
}) => {
  const time = Date.UTC(2026, 11, 9);
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1_000);
  await page.goto("/school/#/cyk");
  await page.locator("#timer-mode").selectOption("interval");
  await enterDigit(page.locator("#work"), "0");
  await enterDigit(page.locator("#workSeconds"), "2");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await enterDigit(page.locator("#rounds"), "5");
  await expect(page.getByRole("button", { name: "Wstrzymaj", exact: true })).toBeVisible();
  await page.clock.fastForward(2_200);
  await expect(page.locator(".cyk-stage > strong")).toHaveText("Przerwa · Runda 1 z 3");
  await expect(page.locator("#rounds")).toHaveValue("5");
  await expect(page.locator("#rounds")).toBeFocused();
  const reset = page.getByRole("button", { name: "Od początku", exact: true });
  await reset.click();
  await expect(page.locator("#dialog").getByRole("button", { name: "Od początku" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reset).toBeFocused();
  await expect(page.locator("#rounds")).toHaveValue("5");
  await reset.click();
  await page.locator("#dialog").getByRole("button", { name: "Od początku" }).click();
  await expect(page.locator(".cyk-stage").getByRole("timer")).toHaveText("00:02");
  await expect(page.locator("#rounds")).toHaveValue("3");
  await expect(reset).toBeFocused();
});

test("Cyk keeps settings through confirmation and a stale save", async ({ page, context }) => {
  await page.goto("/school/#/cyk");
  const other = await context.newPage();
  await other.goto("/school/#/cyk");
  await page.getByRole("button", { name: "30 s", exact: true }).click();
  await expect(other.locator("#workSeconds")).toHaveValue("30");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(other.getByRole("button", { name: "Wstrzymaj", exact: true })).toBeVisible();
  await page.bringToFront();
  const seconds = page.locator("#workSeconds");
  await enterDigit(seconds, "5");
  await other.getByRole("button", { name: "Dodaj 10 sekund" }).click();
  await expect(page.getByRole("button", { name: "Wczytaj nowszy zapis" })).toBeVisible();

  await page.getByRole("button", { name: "Zastosuj", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Zastosować ustawienia?" });
  await expect(seconds).toHaveValue("5");
  const apply = confirm.getByRole("button", { name: "Zastosuj", exact: true });
  await apply.click();
  await expect(apply).toBeDisabled();
  await expect(seconds).toHaveValue("5");

  const reload = confirm.getByRole("button", { name: "Wczytaj nowszy zapis" });
  await reload.click();
  await confirm.getByRole("button", { name: "Wróć do zmian" }).click();
  await expect(seconds).toHaveValue("5");
  await reload.click();
  await confirm.getByRole("button", { name: "Odrzuć zmiany i wczytaj" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(seconds).toHaveValue("30");
});

test("Cyk asks before discarding settings through links or browser history", async ({ page }) => {
  await page.goto("/school/#/");
  await page.getByRole("link", { name: /^Cyk/ }).first().click();
  const seconds = page.locator("#workSeconds");
  await enterDigit(seconds, "5");
  const home = page.locator('a[data-nav="home"]');
  await home.click();
  const confirm = page.getByRole("dialog", { name: "Odrzucić zmiany?" });
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(home).toBeFocused();
  await expect(seconds).toHaveValue("5");
  await expect(page).toHaveURL(/#\/cyk$/);

  await page.goBack();
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Anuluj", exact: true }).click();
  await expect(page).toHaveURL(/#\/cyk$/);
  await expect(seconds).toHaveValue("5");

  await home.click();
  await confirm.getByRole("button", { name: "Odrzuć zmiany i wyjdź" }).click();
  await expect(page.getByRole("heading", { name: "Narzędzia", exact: true })).toBeVisible();
  await page.goBack();
  await expect(seconds).not.toHaveValue("5");
});

test("pausing Cyk at expiry finishes a countdown or pauses the next interval", async ({ page }) => {
  const baseTime = Date.UTC(2026, 11, 9);
  await page.clock.install({ time: baseTime });
  await page.clock.pauseAt(baseTime + 1_000);
  await page.goto("/school/#/cyk");
  await enterDigit(page.locator("#work"), "0");
  await enterDigit(page.locator("#workSeconds"), "2");
  const start = page.getByRole("button", { name: "Start", exact: true });
  const pause = page.getByRole("button", { name: "Wstrzymaj", exact: true });
  const reading = page.getByRole("timer");
  await start.click();
  await expect(pause).toBeVisible();
  // Change wall time without running the periodic tick.
  await page.clock.setSystemTime(baseTime + 3_000);
  await pause.click();
  await expect(page.locator(".cyk-stage").getByRole("status")).toHaveText("Czas minął");
  await expect(reading).toHaveText("00:00");

  await page.locator("#timer-mode").selectOption("interval");
  await enterDigit(page.locator("#rest"), "0");
  await enterDigit(page.locator("#restSeconds"), "3");
  await start.click();
  const rounds = page.locator("#rounds");
  await enterDigit(rounds, "5");
  await expect(pause).toBeVisible();
  await page.clock.setSystemTime(baseTime + 5_001);
  await pause.click();
  await expect(page.locator(".cyk-stage > strong")).toHaveText("Przerwa · Runda 1 z 3");
  await expect(rounds).toHaveValue("5");
  await page.clock.fastForward(5_000);
  await expect(reading).toHaveText("00:03");
});

test("Cyk advances while Gramy is open and keeps its phase after reload", async ({ page }) => {
  const time = Date.UTC(2026, 11, 9);
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1_000);
  await page.goto("/school/#/cyk");
  await page.locator("#timer-mode").selectOption("interval");
  await enterDigit(page.locator("#work"), "0");
  await enterDigit(page.locator("#workSeconds"), "2");
  await enterDigit(page.locator("#rest"), "0");
  await enterDigit(page.locator("#restSeconds"), "9");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Wstrzymaj", exact: true })).toBeVisible();
  await page.goto("/school/#/gramy");
  await expect(page.getByLabel("Nazwa rozgrywek")).toBeVisible();
  await page.clock.fastForward(2_200);
  await page.goto("/school/#/cyk");
  const phase = page.locator(".cyk-stage > strong");
  await expect(phase).toHaveText("Przerwa · Runda 1 z 3");
  await page.reload();
  await expect(phase).toHaveText("Przerwa · Runda 1 z 3");
  await expect(page.getByRole("timer")).toHaveText("00:09");
  await page.clock.fastForward(2_500);
  await page.getByRole("button", { name: "Wstrzymaj", exact: true }).click();
  await enterDigit(page.locator("#workSeconds"), "3");
  await page.getByRole("button", { name: "Wznów", exact: true }).click();
  const restart = page.getByRole("dialog", { name: "Uruchomić od początku?" });
  await expect(
    restart.getByRole("button", { name: "Uruchom od początku", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Wznów", exact: true })).toBeFocused();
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

test("the lesson library retains keyboard focus after rename, archive and deletion", async ({
  page,
}) => {
  await seed(page, (state) => {
    state.activities = {
      sklady: {
        active: { id: "first", name: "Pierwszy" },
        saved: [
          { id: "second", name: "Drugi", data: state.groups },
          { id: "third", name: "Trzeci", data: state.groups },
        ],
      },
    };
  });
  await page.goto("/school/#/sklady");
  await page.getByRole("button", { name: "Zapisane składy Pierwszy" }).press("Enter");
  const library = page.getByRole("dialog");
  const secondOptions = library.getByRole("button", { name: "Opcje: Drugi" });
  await secondOptions.press("Enter");
  await expect(library.getByRole("button", { name: "Zmień nazwę", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(library.getByLabel("Nazwa", { exact: true })).toBeFocused();
  await library.getByLabel("Nazwa", { exact: true }).fill("Niezapisana nazwa");
  await library.getByRole("button", { name: "Anuluj", exact: true }).press("Enter");
  await expect(secondOptions).toBeFocused();

  await page.keyboard.press("Enter");
  await library.getByRole("button", { name: "Archiwizuj", exact: true }).press("Enter");
  const third = library.getByRole("button", { name: /^Trzeci/ });
  await expect(third).toBeFocused();
  await library.getByRole("button", { name: "Opcje: Trzeci" }).press("Enter");
  await library.getByRole("button", { name: "Archiwizuj", exact: true }).press("Enter");
  await expect(library.getByRole("button", { name: /^Pierwszy/ })).toBeFocused();

  await library.getByRole("button", { name: "Archiwum", exact: true }).press("Enter");
  await library.getByRole("button", { name: /^Drugi/ }).press("Enter");
  await library.getByRole("button", { name: "Usuń", exact: true }).press("Enter");
  await expect(library.getByRole("button", { name: "Anuluj", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(library.getByRole("button", { name: "Usuń trwale", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(third).toBeFocused();

  await page.keyboard.press("Enter");
  await library.getByRole("button", { name: "Usuń", exact: true }).press("Enter");
  await library.getByRole("button", { name: "Usuń trwale", exact: true }).press("Enter");
  await expect(
    library.getByRole("heading", { name: "Zapisane składy", exact: true }),
  ).toBeFocused();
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
  await page.goto("/school/");
  await upload(
    page,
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

test("shared dialogs still validate and return focus at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/school/#/gramy");
  const teams = page.getByRole("button", { name: "Dodaj drużyny", exact: true });
  await teams.press("Enter");
  await expect(page.getByRole("dialog", { name: "Edytuj drużyny" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(teams).toBeFocused();

  const backup = page.getByRole("button", { name: "Kopia zapasowa", exact: true });
  await backup.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Kopia zapasowa" });
  await dialog.locator("input[type=file]").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  });
  await expect(dialog.getByRole("status")).toContainText("Nie można odczytać pliku");
  await page.keyboard.press("Escape");
  await expect(backup).toBeFocused();

  await page.goto("/school/#/losik");
  await page.getByRole("radio", { name: "Jedna osoba" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Kolejka" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Ułóż kolejkę", exact: true })).toBeVisible();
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
  await page.getByRole("button", { name: "Kopia zapasowa" }).click();
  const exported: ReturnType<typeof createBackup> = JSON.parse(await downloadContents(page));
  expect(exported.ocenomat.machines).toEqual([]);
  expect(exported.workspace?.lockerSessions).toEqual({});
  expect(exported.workspace?.classes.map((entry) => entry.name)).toContain("7B · przykład");
});

/** Damage the teaching data without changing its revision. */
async function corruptTimer(page: Page, contents: string) {
  await page.evaluate(
    ({ name, contents }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const transaction = database.transaction("documents", "readwrite");
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onabort = () => {
            database.close();
            reject(transaction.error);
          };
          const store = transaction.objectStore("documents");
          const timer = store.get("timer");
          timer.onsuccess = () => store.put({ ...timer.result, contents });
        };
      }),
    { name: databaseName, contents },
  );
}

test("downloads damaged lesson data and restores a working backup", async ({ page }) => {
  await seed(page);
  await page.goto("/school/#/ocenomat");
  const progress = page.getByText(/^Pozostało skrytek:/);
  await expect(progress).toHaveText("Pozostało skrytek: 1 z 2");
  const backup = page.getByRole("button", { name: "Kopia zapasowa" });
  const close = page.getByRole("dialog").getByRole("button", { name: "Zamknij", exact: true });
  await backup.click();
  const goodCopy = await downloadContents(page);
  await close.click();

  const damaged = "{damaged timer";
  await corruptTimer(page, damaged);
  await page.reload();
  const warning = page.locator("#local-label");
  await expect(warning).toContainText("Nie można odczytać zapisu Klasowni");
  await backup.click();
  const recovery = JSON.parse(await downloadContents(page, "Pobierz uszkodzony zapis"));
  expect(recovery.documents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: "timer", contents: damaged }),
      expect.objectContaining({ key: "cabinet:fractions" }),
    ]),
  );
  await close.click();

  await upload(page, goodCopy);
  await expect(warning).not.toContainText("Nie można odczytać zapisu Klasowni");
  await expect(progress).toHaveText("Pozostało skrytek: 1 z 2");
  await page.goto("/school/#/klasy");
  await expect(page.getByText("7B · przykład")).toBeVisible();
});

test("a clean class list follows a save from another tab", async ({ context, page }) => {
  await page.goto("/school/#/klasy");
  const other = await secondTab(context);
  const options = other.getByRole("button", { name: "Opcje klasy: 7B · przykład" });
  await options.focus();
  await addClass(page, "Nowszy zapis");
  await expect(other.getByText("Nowszy zapis", { exact: true })).toBeVisible();
  await expect(options).toBeFocused();
  await addClass(other, "Następny zapis");
  await expect(page.getByText("Następny zapis", { exact: true })).toBeVisible();
});

test("a conflicting class can load the newer version without leaving the editor", async ({
  context,
  page,
}) => {
  await seed(page);
  await page.goto("/school/#/klasy");
  await expect(page.getByText("7B · przykład")).toBeVisible();
  const other = await secondTab(context);
  await expect(other.getByText("7B · przykład")).toBeVisible();
  for (const [tab, name] of [
    [other, "Robocza klasa"],
    [page, "Nowszy zapis"],
  ] as const) {
    await tab.getByRole("button", { name: "Opcje klasy: 7B · przykład" }).click();
    await tab.getByRole("button", { name: "Edytuj klasę", exact: true }).click();
    await tab.getByLabel("Nazwa klasy").fill(name);
  }
  await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
  await expect(page.getByText("Nowszy zapis", { exact: true })).toBeVisible();
  const save = other.getByRole("button", { name: "Zapisz zmiany", exact: true });
  const load = other.getByRole("button", { name: "Wczytaj nowszy zapis" });
  const name = other.getByLabel("Nazwa klasy");
  await other.bringToFront();
  await save.click();
  await expect(other.locator("#dialog .dialog-actions")).toContainText("Nie zapisano zmian.");
  await expect(save).toBeDisabled();
  await expect(name).toHaveValue("Robocza klasa");
  await load.click();
  await other.getByRole("button", { name: "Wróć do zmian", exact: true }).click();
  await expect(load).toBeFocused();
  await expect(name).toHaveValue("Robocza klasa");
  await load.click();
  await other.getByRole("button", { name: "Odrzuć zmiany i wczytaj", exact: true }).click();
  await expect(name).toHaveValue("Nowszy zapis");
  await expect(save).toBeEnabled();
  await name.fill("Poprawiona klasa");
  await save.click();
  await expect(page.getByText("Poprawiona klasa", { exact: true })).toBeVisible();
});

/** Open another tab sharing the origin's storage. @param context Current browser profile. */
async function secondTab(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto("/school/#/klasy");
  return page;
}

test("class options flip inward at the viewport edge and return focus on Escape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 320 });
  await page.goto("/school/#/klasy");
  const trigger = page.getByRole("button", { name: /Opcje klasy:/ });
  await trigger.evaluate((button) => {
    Object.assign(button.style, { position: "fixed", left: "4px", bottom: "4px" });
  });
  await trigger.press("Enter");
  const panel = page.locator(".options-panel:popover-open");
  await expect(panel.getByRole("button").first()).toBeFocused();
  await expect
    .poll(async () => {
      const [anchor, menu] = await Promise.all([trigger.boundingBox(), panel.boundingBox()]);
      if (!anchor || !menu) return false;
      const gap = anchor.y - menu.y - menu.height;
      return menu.x >= 0 && menu.x + menu.width <= 360 && gap >= 0 && gap < 24;
    })
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("keeps action hints open on hover and dismisses them with Escape", async ({ page }) => {
  await page.goto("/school/#/cyk");
  const board = page.getByRole("button", { name: "Na tablicę", exact: true });
  const hint = page.getByRole("tooltip");
  await board.hover();
  await expect(hint).toBeVisible();
  await hint.hover();
  await expect(hint).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hint).not.toBeVisible();
  await page.mouse.move(1, 1);
  await board.focus();
  await expect(hint).toBeVisible();
  await expect(board).toHaveAccessibleDescription("Pokaż na pełnym ekranie");
  await page.keyboard.press("Escape");
  await expect(board).toBeFocused();
  await expect(board).not.toHaveAccessibleDescription("Pokaż na pełnym ekranie");
});

test("draws by touch without animating when reduced motion is enabled", async ({
  browser,
  browserName,
  baseURL,
}) => {
  test.skip(browserName !== "chromium", "Touch emulation runs in Chromium.");
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    await seed(page);
    await page.goto("/school/#/losik");
    await page.getByRole("button", { name: "Losuj", exact: true }).tap();
    await expect(page.locator(".draw-name")).not.toBeEmpty();
    await expect(page.locator(".roulette-reel")).toHaveCount(0);
    await expect(page.getByRole("tooltip")).not.toBeVisible();
  } finally {
    await context.close();
  }
});
