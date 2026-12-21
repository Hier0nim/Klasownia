import { For, createMemo } from "solid-js";
import { displayName, displayNames } from "../participants/names.ts";
import "./rosters.css";
import { teamPaint } from "./team-colors.ts";

/** Show membership and attendance in fixture order. @param props Optional roster context for name labels. */
export function TeamRosters(props: {
  teams: import("../../app/workspace-schema.ts").Team[];
  students?: readonly import("../../app/workspace-schema.ts").Student[];
}) {
  const names = createMemo(() =>
    displayNames([...(props.students ?? []), ...props.teams.flatMap((team) => team.members)]),
  );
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
                    .map(
                      (person) => displayName(person, names()) + (person.absent ? " (nieob.)" : ""),
                    )
                    .join(", ")
                : "Bez listy zawodników"}
            </p>
          </li>
        )}
      </For>
    </ul>
  );
}
