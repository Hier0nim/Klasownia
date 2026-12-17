const assert = require("node:assert/strict");
const test = require("node:test");

/** Construct a fixture as stored by the classroom dashboard. @param {number} a Home team. @param {number} b Away team. @param {number} court Planned court. */
function fixture(a, b, court = 1) {
  return {
    court,
    a,
    b,
    done: false,
    started: false,
    score: [0, 0],
    clock: { seconds: 240, left: 240, ends: 0 },
  };
}

test("a free court immediately gets an eligible match from later in the plan", async () => {
  const { courtLineup } = await import("../../src/features/gramy/session.ts");
  const game = {
    courts: 2,
    teams: [0, 1, 2, 3, 4, 5],
    matches: [fixture(0, 1), fixture(2, 3, 2), fixture(0, 2), fixture(4, 5), fixture(0, 5)],
  };
  assert.deepEqual(
    courtLineup(game).map(({ index }) => index),
    [0, 1],
  );
  game.matches[0].done = true;
  game.matches[1].started = true;
  game.matches[1].clock.ends = 5000;
  assert.deepEqual(
    courtLineup(game).map(({ index }) => index),
    [3, 1],
  );
  assert.deepEqual(courtLineup(game)[0].choices, [3, 4]);
});

test("a teacher can replace an upcoming pair but cannot move one that has started", async () => {
  const { canPlayOn, chooseMatch, courtLineup } =
    await import("../../src/features/gramy/session.ts");
  const game = {
    courts: 2,
    teams: [0, 1, 2, 3, 4, 5],
    matches: [fixture(0, 1), fixture(2, 3, 2), fixture(3, 0), fixture(4, 5)],
  };
  assert.equal(chooseMatch(game, 2, 2), true);
  assert.deepEqual(
    courtLineup(game).map(({ index }) => index),
    [3, 2],
  );
  game.matches[2].court = 2;
  game.matches[2].started = true;
  assert.equal(chooseMatch(game, 2, 1), false);
  assert.equal(canPlayOn(game.matches, 0, 1), false);
  assert.equal(canPlayOn(game.matches, 2, 1), false);
  assert.deepEqual(
    courtLineup(game).map(({ index }) => index),
    [3, 2],
  );
});

test("paused and timed-out matches keep teams reserved until completion", async () => {
  const { availableMatches, courtLineup } = await import("../../src/features/gramy/session.ts");
  const game = {
    courts: 2,
    teams: [0, 1, 2, 3],
    matches: [fixture(0, 1, 2), fixture(1, 2), fixture(2, 3)],
  };
  game.matches[0].started = true;
  for (const left of [180, 0]) {
    game.matches[0].clock.left = left;
    assert.deepEqual(
      courtLineup(game).map(({ index }) => index),
      [2, 0],
    );
    assert.deepEqual(availableMatches(game.matches, 1), [2]);
  }
  game.matches[0].done = true;
  assert.deepEqual(availableMatches(game.matches, 1), [1, 2]);
});

test("later roster edits preserve completed match lineups and attendance", async () => {
  const { saveMatchTeams } = await import("../../src/features/gramy/session.ts");
  const game = {
    teams: [
      { name: "Sowy", members: [{ name: "Ala", absent: true }] },
      { name: "Lisy", members: [] },
    ],
  };
  const match = { a: 0, b: 1 };
  saveMatchTeams(game, match);
  game.teams[0].members[0].absent = false;
  game.teams[0].name = "Wilki";
  saveMatchTeams(game, match);
  assert.equal(match.teams[0].name, "Sowy");
  assert.equal(match.teams[0].members[0].absent, true);
});

for (const score of [true, false])
  test(`finishing an unstarted fixture freezes its pair once and leaves the other court alone (score=${score})`, async () => {
    const { chooseMatch, courtLineup, finishMatch } =
      await import("../../src/features/gramy/session.ts");
    const game = {
      stage: "live",
      courts: 2,
      score,
      teams: ["Lisy", "Sowy", "Rysie", "Wilki", "Sarny"].map((name, id) => ({
        name,
        members: [{ id: String(id), name: "Ada" }],
      })),
      matches: [fixture(0, 1), { ...fixture(2, 3, 2), started: true }, fixture(4, 0, 2)],
    };
    assert.equal(chooseMatch(game, 1, 2), true);
    const before = structuredClone(game);
    assert.equal(finishMatch(game, 2, 1), true);
    assert.deepEqual(game.matches, [
      before.matches[0],
      before.matches[1],
      {
        ...before.matches[2],
        court: 1,
        done: true,
        teams: [before.teams[4], before.teams[0]],
      },
    ]);
    assert.deepEqual(
      courtLineup(game).map(({ index }) => index),
      [0, 1],
    );
    game.teams[4].members = [];
    assert.equal(finishMatch(game, 2, 1), false);
    assert.deepEqual(game.matches[2].teams, [before.teams[4], before.teams[0]]);
  });
