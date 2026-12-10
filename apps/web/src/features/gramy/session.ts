import type { Fixture, Tournament } from "../../app/workspace-schema.ts";
import { secondsLeft, toggleClock } from "../cyk/clock.ts";

export type CourtPosition = { court: number } & (
  | { match: Fixture; index: number; choices?: number[] }
  | { match?: undefined; index?: undefined; choices: number[] }
);

function sharesTeam(first: Fixture, second: Fixture) {
  return (
    first.a === second.a || first.a === second.b || first.b === second.a || first.b === second.b
  );
}

/** Check for team and court conflicts against unfinished matches already in play. */
export function canPlayOn(matches: Fixture[], index: number, court: number) {
  const match = matches[index];
  if (
    !Number.isInteger(court) ||
    court < 1 ||
    !match ||
    match.done ||
    (match.started && match.court !== court)
  )
    return false;
  return !matches.some(
    (other, number) =>
      index !== number &&
      !other.done &&
      other.started &&
      (court === other.court || sharesTeam(match, other)),
  );
}

/** Check that unfinished matches in play have valid courts and no conflicts. */
export function hasPlayableFixtures(game: Tournament) {
  if (!["live", "paused"].includes(game.stage)) return true;
  const courts = Math.min(game.courts, Math.floor(game.teams.length / 2));
  return game.matches.every(
    (match, index) =>
      match.done ||
      !match.started ||
      (match.court <= courts && canPlayOn(game.matches, index, match.court)),
  );
}

/** List unstarted fixtures with two free teams in plan order. */
export function availableMatches(matches: Fixture[], court: number) {
  return matches.flatMap((match, index) =>
    !match.started && canPlayOn(matches, index, court) ? [index] : [],
  );
}

/** Assign an unstarted fixture to a court. A manual choice takes priority over other suggestions. */
export function chooseMatch(game: Tournament, court: number, index: number) {
  if (!availableMatches(game.matches, court).includes(index)) return false;
  game.courtChoices = Object.fromEntries(
    Object.entries(game.courtChoices || {}).filter(
      ([, other]) => game.matches[other] && !sharesTeam(game.matches[index], game.matches[other]),
    ),
  );
  game.courtChoices[court] = index;
  return true;
}

/** Running, paused, and timed-out matches keep their court until completion. */
export function courtLineup(game: Tournament): CourtPosition[] {
  const { matches } = game;
  const count = Math.min(game.courts, Math.floor(game.teams.length / 2));
  const lineup: CourtPosition[] = Array.from({ length: count }, (_, index) => ({
    court: index + 1,
    choices: [],
  }));
  const booked: Fixture[] = [];
  for (const [index, match] of matches.entries()) {
    if (match.done || !match.started) continue;
    const position = lineup.findIndex((entry) => entry.court === match.court && !entry.match);
    if (position === -1) continue;
    lineup[position] = { court: lineup[position].court, match, index };
    booked.push(match);
  }
  for (const [at, position] of lineup.entries()) {
    if (position.match) continue;
    position.choices = availableMatches(matches, position.court);
    const index = game.courtChoices?.[position.court];
    if (
      index === undefined ||
      !position.choices.includes(index) ||
      booked.some((other) => sharesTeam(matches[index], other))
    )
      continue;
    lineup[at] = { ...position, match: matches[index], index };
    booked.push(matches[index]);
  }
  for (const [at, position] of lineup.entries()) {
    if (position.match) continue;
    const index = position.choices.find(
      (candidate) => !booked.some((other) => sharesTeam(matches[candidate], other)),
    );
    if (index === undefined) continue;
    lineup[at] = { ...position, match: matches[index], index };
    booked.push(matches[index]);
  }
  return lineup;
}

/** Freeze the lineups at completion. Later attendance and team edits leave them intact. */
export function saveMatchTeams(game: Tournament, match: Fixture) {
  match.teams ??= structuredClone([game.teams[match.a], game.teams[match.b]]);
}

/** Finish an active fixture and freeze its roster. @param game Tournament. @param index Fixture index. @param court Assigned court. */
export function finishMatch(game: Tournament, index: number, court: number) {
  if (game.stage !== "live" || !canPlayOn(game.matches, index, court)) return false;
  const match = game.matches[index];
  match.court = court;
  match.clock.left = secondsLeft(match.clock);
  match.clock.ends = 0;
  saveMatchTeams(game, match);
  match.done = true;
  if (game.matches.every((fixture) => fixture.done)) game.stage = "finished";
  return true;
}

/** Stop expired match clocks. @param game Tournament. @param now Current time in milliseconds. */
export function expireMatchClocks(game: Tournament, now: number) {
  let changed = false;
  for (const match of game.matches) {
    if (match.clock.ends && !secondsLeft(match.clock, now)) {
      match.clock = { ...match.clock, left: 0, ends: 0 };
      changed = true;
    }
  }
  return changed;
}

/** Stop tournament clocks. @param game Tournament. @param resume Remember clocks to resume later. */
export function pauseGameClocks(game: Tournament, resume = false) {
  for (const match of game.matches) {
    match.resumeOnSession = resume && Boolean(match.clock.ends && secondsLeft(match.clock));
    if (match.clock.ends) toggleClock(match.clock);
  }
}

/** Resume clocks that were running before the session pause. @param game Tournament. */
export function resumeGameClocks(game: Tournament) {
  for (const match of game.matches) {
    if (match.resumeOnSession && !match.done && match.clock.left) toggleClock(match.clock);
    delete match.resumeOnSession;
  }
}
