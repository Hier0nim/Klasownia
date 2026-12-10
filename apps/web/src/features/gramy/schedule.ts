import { clock } from "../cyk/clock.ts";
import type { Fixture, Tournament } from "../../app/workspace-schema.ts";

/** Generate unique round-robin pairs for teamCount, grouped into conflict-free rounds. */
function roundRobin(teamCount: number) {
  const rotation = Array.from({ length: teamCount }, (_, index) => index);
  if (teamCount % 2) rotation.push(-1);
  const rounds = [];
  for (let round = 0; round < rotation.length - 1; round++) {
    const pairs = [];
    for (let index = 0; index < rotation.length / 2; index++) {
      const pair = [rotation[index], rotation[rotation.length - 1 - index]];
      if (!pair.includes(-1)) pairs.push(pair);
    }
    rounds.push(pairs);
    rotation.splice(1, 0, rotation.pop()!);
  }
  return rounds;
}
/** Build court slots from game settings. Prefer even participation, then a break between fixtures. */
export function makeSchedule(game: Tournament): Fixture[] {
  const teams = game.teams.length;
  if (teams < 2) return [];
  const rounds = roundRobin(teams);
  const availableSlots = Math.floor((game.duration + game.change) / (game.minutes + game.change));
  if (!availableSlots) return [];
  const maxPerSlot = Math.min(game.courts, Math.floor(teams / 2));
  const pairs = rounds.flat();
  const matches: Fixture[] = [];
  const played = Array<number>(teams).fill(0);
  let previous = new Set<number>();
  for (let round = 0; round < availableSlots && pairs.length; round++) {
    const current = new Set<number>();
    for (let court = 1; court <= maxPerSlot; court++) {
      const eligible = pairs.filter((pair) => !pair.some((team) => current.has(team)));
      if (!eligible.length) break;
      const pairWeight = (pair: number[]) =>
        pair.reduce((total, team) => total + played[team] * 8 + Number(previous.has(team)), 0);
      eligible.sort((first, second) => pairWeight(first) - pairWeight(second));
      const [pair] = pairs.splice(pairs.indexOf(eligible[0]), 1);
      const [a, b] = pair;
      played[a]++;
      played[b]++;
      current.add(a);
      current.add(b);
      matches.push({
        a,
        b,
        slot: round + 1,
        court,
        score: [0, 0],
        started: false,
        done: false,
        clock: clock(game.minutes * 60),
      });
    }
    previous = current;
  }
  return matches;
}
/** Show games per team and planned minutes, including breaks between time slots. */
export function scheduleSummary(schedule: Fixture[], game: Tournament) {
  const counts = game.teams.map(
    (_, index) => schedule.filter((match) => match.a === index || match.b === index).length,
  );
  const least = Math.min(...counts);
  const most = Math.max(...counts);
  const slots = schedule.at(-1)?.slot || 0;
  const minutes = slots ? slots * game.minutes + (slots - 1) * game.change : 0;
  const games = least === most ? String(least) : least + "–" + most;
  return (
    "Drużyny: " + game.teams.length + " · Mecze na drużynę: " + games + " · " + minutes + " min"
  );
}

/** Rank teams by points, then score difference. Count completed matches only. */
export function standings(game: Tournament) {
  if (!game.score || !game.matches.some((match) => match.done)) return [];
  const totals = game.teams.map((team) => ({
    name: team.name,
    played: 0,
    points: 0,
    difference: 0,
  }));
  for (const match of game.matches.filter((item) => item.done)) {
    const [home, away] = match.score;
    const a = totals[match.a];
    const b = totals[match.b];
    a.played++;
    b.played++;
    a.points += home === away ? 1 : home > away ? 3 : 0;
    b.points += home === away ? 1 : home < away ? 3 : 0;
    a.difference += home - away;
    b.difference += away - home;
  }
  totals.sort((a, b) => b.points - a.points || b.difference - a.difference);
  return totals;
}
