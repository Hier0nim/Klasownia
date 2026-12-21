import type { Fixture, Tournament } from "../../../src/app/workspace-schema.ts";

const assert: typeof import("node:assert/strict") = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");

/** Construct a fixture as stored by the classroom dashboard. @param {number} a Home team. @param {number} b Away team. @param {number} court Planned court. */
function fixture(a: number, b: number, court = 1): Fixture {
  return {
    a,
    b,
    slot: 1,
    court,
    done: false,
    started: false,
    score: [0, 0],
    clock: { seconds: 240, left: 240, ends: 0 },
  };
}

function tournament(
  teamCount: number,
  matches: Fixture[],
  extra: Partial<Tournament> = {},
): Tournament {
  return {
    teams: Array.from({ length: teamCount }, (_, index) => ({
      name: `Drużyna ${index}`,
      color: index,
      members: [{ id: String(index), name: "Ada" }],
    })),
    matches,
    courts: 2,
    duration: 14,
    minutes: 4,
    change: 1,
    score: true,
    stage: "setup",
    ...extra,
  };
}

test("a free court immediately gets an eligible match from later in the plan", async () => {
  const { courtLineup } = await import("../../../src/features/gramy/session.ts");
  const game = tournament(6, [
    fixture(0, 1),
    fixture(2, 3, 2),
    fixture(0, 2),
    fixture(4, 5),
    fixture(0, 5),
  ]);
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
    await import("../../../src/features/gramy/session.ts");
  const game = tournament(6, [fixture(0, 1), fixture(2, 3, 2), fixture(3, 0), fixture(4, 5)]);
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
  const { availableMatches, courtLineup } = await import("../../../src/features/gramy/session.ts");
  const game = tournament(4, [fixture(0, 1, 2), fixture(1, 2), fixture(2, 3)]);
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
  const { saveMatchTeams } = await import("../../../src/features/gramy/session.ts");
  const game = tournament(2, [], {
    teams: [
      { name: "Sowy", members: [{ id: "a", name: "Ala", absent: true }] },
      { name: "Lisy", members: [] },
    ],
  });
  const match = fixture(0, 1);
  saveMatchTeams(game, match);
  game.teams[0].members[0].absent = false;
  game.teams[0].name = "Wilki";
  saveMatchTeams(game, match);
  assert.ok(match.teams);
  assert.equal(match.teams[0].name, "Sowy");
  assert.equal(match.teams[0].members[0].absent, true);
});

for (const score of [true, false])
  test(`finishing an unstarted fixture freezes its pair once and leaves the other court alone (score=${score})`, async () => {
    const { chooseMatch, courtLineup, finishMatch } =
      await import("../../../src/features/gramy/session.ts");
    const game = tournament(
      5,
      [fixture(0, 1), { ...fixture(2, 3, 2), started: true }, fixture(4, 0, 2)],
      {
        stage: "live",
        score,
        teams: ["Lisy", "Sowy", "Rysie", "Wilki", "Sarny"].map((name, id) => ({
          name,
          members: [{ id: String(id), name: "Ada" }],
        })),
      },
    );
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
