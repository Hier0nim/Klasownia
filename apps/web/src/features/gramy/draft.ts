import { shuffle } from "../losik/turns.ts";
import { classRoster, type Activity } from "../activities/model.ts";
import type { SavedClass, Team, Workspace } from "../../app/workspace-schema.ts";
import { id } from "../../app/storage.ts";

/** Copy editable rules and attendance, never fixtures or clocks. @param previous Finished game. */
export function replayDraft(
  previous: Activity<"gramy">,
): Pick<Activity<"gramy">, "data" | "roster"> {
  const { teams, courts, duration, minutes, change, score } = previous.data;
  return {
    roster: structuredClone(previous.roster),
    data: {
      stage: "setup",
      teams: structuredClone(teams),
      matches: [],
      courtChoices: {},
      courts,
      duration,
      minutes,
      change,
      score,
    },
  };
}

/** Two editable sides for a match without a player list. */
export function quickTeams(): Team[] {
  return [
    { name: "Niebiescy", color: 0, members: [] },
    { name: "Pomarańczowi", color: 1, members: [] },
  ];
}

/** Give every team a unique ID at kickoff while keeping existing unique IDs. */
export function ensureTeamIds(teams: Team[]): void {
  const reserved = new Set(teams.map((team) => team.teamId));
  const used = new Set<string>();
  for (const team of teams) {
    if (team.teamId && !used.has(team.teamId)) {
      used.add(team.teamId);
      continue;
    }
    let next = id();
    while (!next || reserved.has(next) || used.has(next)) next = id();
    team.teamId = next;
    used.add(next);
  }
}

/** Replace only an existing lineup. Empty sides stay empty and detaching keeps every player.
 * @param state Editable workspace. @param entry Selected class, or undefined to detach.
 */
export function changeGameClass(
  state: Workspace,
  entry?: SavedClass,
  roster?: Workspace["sources"][string],
) {
  const { game } = state;
  const previous = state.sources.gramy;
  if (game.stage !== "setup" || previous?.classId === entry?.id) return;
  const active = state.activities?.gramy?.active;
  if (active && previous && active.name === previous.label) active.name = entry?.name ?? "";
  if (!entry) {
    delete state.sources.gramy;
    return;
  }
  state.sources.gramy = roster ?? classRoster(entry);
  if (!game.teams.some((team) => team.members.length)) return;
  for (const team of game.teams) team.members = [];
  const players = roster
    ? roster.students.filter((person) => !roster.excluded.includes(person.id))
    : entry.students;
  shuffle(players).forEach((player, index) => {
    game.teams[index % game.teams.length].members.push(structuredClone(player));
  });
}
