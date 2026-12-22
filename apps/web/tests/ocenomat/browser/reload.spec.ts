import { test } from "../../support/browser/journey-test.ts";

test("reloading keeps the selected set and opened locker", async ({
  ocenomat,
  workspace,
  page,
}) => {
  await ocenomat.open();
  await page.getByTestId("locker-create-own").click();
  await page.getByTestId("set-name-input").fill("Lasy");
  await page.getByTestId("set-task-url").first().fill("https://example.org/las");
  await page.getByTestId("set-save").click();
  await ocenomat.expectSelectedSet("Lasy");
  const reveal = await ocenomat.revealDoor(1);
  await reveal.close();
  await workspace.reload();
  await ocenomat.expectSelectedSet("Lasy");
  await ocenomat.expectDoors({ opened: 1, closed: 0 });
});
