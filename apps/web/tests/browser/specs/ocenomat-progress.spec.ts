import { test } from "../fixtures/ocenomat-test.ts";

test("saving attendance keeps both locker doors open on the current board", async ({ board }) => {
  await board.expectDoors({ opened: 1, closed: 1 });
  const reveal = await board.revealDoor(2);
  await reveal.close();
  await board.expectDoors({ opened: 2, closed: 0 });

  await board.configureQueue("demo");
  await board.expectDoors({ opened: 2, closed: 0 });
});

test("saving attendance keeps both locker doors closed after a new round", async ({ board }) => {
  await board.expectDoors({ opened: 1, closed: 1 });
  await board.startNewRound();
  await board.expectDoors({ opened: 0, closed: 2 });

  await board.configureQueue("demo");
  await board.expectDoors({ opened: 0, closed: 2 });
});
