import { For } from "solid-js";
import "./rosters.css";
import { teamPaint } from "./team-colors.ts";

/** Show membership and attendance in fixture order. */
export function TeamRosters(props: { teams: import("../../app/workspace-schema.ts").Team[] }) {
  return (
    <ul class="roster-list">
      <For each={props.teams}>
        {(team, index) => (
          <li>
            <strong class="team-label" style={{ "--team-paint": teamPaint(team.color ?? index()) }}>
              {team.name}
            </strong>
            <p>
              {team.members?.length
                ? team.members
                    .map((person) => person.name + (person.absent ? " (nieob.)" : ""))
                    .join(", ")
                : "Bez listy zawodników"}
            </p>
          </li>
        )}
      </For>
    </ul>
  );
}
