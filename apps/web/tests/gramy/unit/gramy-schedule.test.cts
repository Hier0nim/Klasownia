import type { Tournament } from "../../../src/app/workspace-schema.ts";

const assert: typeof import("node:assert/strict") = require("node:assert/strict");
const test: typeof import("node:test").test = require("node:test");
const schedule = import("../../../src/features/gramy/schedule.ts");

/** Build a game with teamCount teams and a duration in minutes. */
function tournament(teamCount: number, duration = 14): Tournament {
  return {
    teams: Array.from({ length: teamCount }, (_, i) => ({ name: String(i), members: [] })),
    matches: [],
    stage: "setup",
    score: true,
    courts: 2,
    duration,
    minutes: 4,
    change: 1,
  };
}

for (const { name, appearances, courts, duration, fixtures } of [
  {
    name: "six teams play twice each",
    appearances: [2, 2, 2, 2, 2, 2],
    courts: 2,
    duration: 14,
    fixtures: 6,
  },
  {
    name: "three of five teams get one bye each",
    appearances: [2, 2, 2, 3, 3],
    courts: 2,
    duration: 14,
    fixtures: 6,
  },
  {
    name: "nine teams play four times each after linked swaps",
    appearances: Array(9).fill(4),
    courts: 3,
    duration: 29,
    fixtures: 18,
  },
]) {
  test(`${name} without repeat opponents or double bookings`, async () => {
    const { makeSchedule } = await schedule;
    const game = tournament(appearances.length, duration);
    game.courts = courts;
    const matches = makeSchedule(game);
    assert.equal(matches.length, fixtures);
    const pairs = new Set<string>();
    const bookings = new Set<string>();
    const counts = game.teams.map(() => 0);
    for (const [i, { a, b, slot, court }] of matches.entries()) {
      assert.equal(slot, Math.floor(i / courts) + 1);
      assert.equal(court, (i % courts) + 1);
      pairs.add(`${Math.min(a, b)}:${Math.max(a, b)}`);
      for (const team of [a, b]) {
        bookings.add(`${slot}:${team}`);
        counts[team]++;
      }
    }
    assert.equal(pairs.size, fixtures);
    assert.equal(bookings.size, 2 * fixtures);
    assert.deepEqual(counts.sort(), appearances);
  });
}

test("two teams get one full match even with only one minute available", async () => {
  const { makeSchedule } = await schedule;
  const matches = makeSchedule(tournament(2, 1));
  assert.equal(matches.length, 1);
  const [{ a, b, slot, court, clock }] = matches;
  assert.deepEqual([a, b, slot, court], [0, 1, 1, 1]);
  assert.deepEqual(clock, { seconds: 240, left: 240, ends: 0 });
});

test("a tournament stays empty when no full match fits", async () => {
  const { makeSchedule } = await schedule;
  assert.deepEqual(makeSchedule(tournament(4, 3)), []);
});

test("planning leaves live scores, team indices and manual court choices intact", async () => {
  const { makeSchedule } = await schedule;
  const game = tournament(6);
  game.stage = "live";
  game.matches = [
    {
      a: 4,
      b: 1,
      slot: 1,
      court: 1,
      started: true,
      done: false,
      score: [3, 2],
      clock: { seconds: 240, left: 90, ends: 0 },
    },
    {
      a: 5,
      b: 0,
      slot: 2,
      court: 1,
      started: false,
      done: false,
      score: [0, 0],
      clock: { seconds: 240, left: 240, ends: 0 },
    },
  ];
  game.courtChoices = { 2: 1 };
  const saved = structuredClone(game);
  makeSchedule(game);
  assert.deepEqual(game, saved);
});
