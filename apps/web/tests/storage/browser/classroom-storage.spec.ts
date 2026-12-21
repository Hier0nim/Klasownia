import { expect, test } from "./classroom-test.ts";

test("a class survives reopening, reaches another tab and transfers to a fresh profile", async ({
  browser,
  context,
  page,
  openClassroom,
}) => {
  await openClassroom(page);
  const { groupId, participantIds } = await page.evaluate(async () =>
    (await window.classroom).create(),
  );
  expect(new Set(participantIds).size).toBe(2);
  const follower = await context.newPage();
  await openClassroom(follower);
  await follower.evaluate(async (id) => (await window.classroom).watch(id), groupId);
  await expect(follower).toHaveTitle("7A");
  await page.evaluate(async (id) => (await window.classroom).rename(id), groupId);
  await expect(follower).toHaveTitle("7B");
  await follower.close();
  await page.reload();
  const expected = { name: "7B", ids: participantIds };
  expect(await page.evaluate(async (id) => (await window.classroom).roster(id), groupId)).toEqual(
    expected,
  );
  const file = await page.evaluate(async () => (await window.classroom).exportCopy());
  const destination = await browser.newContext();
  try {
    const receiving = await destination.newPage();
    await openClassroom(receiving);
    await receiving.evaluate(async (text) => (await window.classroom).restore(text), file);
    expect(
      await receiving.evaluate(async (id) => (await window.classroom).roster(id), groupId),
    ).toEqual(expected);
  } finally {
    await destination.close();
  }
});
