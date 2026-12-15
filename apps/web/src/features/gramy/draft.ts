import type { Activity } from "../activities/model.ts";
import type { Team } from "../../app/workspace-schema.ts";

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
