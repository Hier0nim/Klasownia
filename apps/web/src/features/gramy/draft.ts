import { shuffle } from "../losik/turns.ts";
import { classRoster, type Activity } from "../activities/model.ts";
import type { SavedClass, Team, Workspace } from "../../app/workspace-schema.ts";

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

/** Replace only an existing lineup. Empty sides stay empty and detaching keeps every player.
 * @param state Editable workspace. @param entry Selected class, or undefined to detach.
 */
export function changeGameClass(state: Workspace, entry?: SavedClass) {
  const { game } = state;
  const previous = state.sources.gramy;
  if (game.stage !== "setup" || previous?.classId === entry?.id) return;
  const active = state.activities?.gramy?.active;
  if (active && previous && active.name === previous.label) active.name = entry?.name ?? "";
  if (!entry) {
    delete state.sources.gramy;
    return;
  }
  state.sources.gramy = classRoster(entry);
  if (!game.teams.some((team) => team.members.length)) return;
  for (const team of game.teams) team.members = [];
  shuffle(entry.students).forEach((player, index) => {
    game.teams[index % game.teams.length].members.push(structuredClone(player));
  });
}
