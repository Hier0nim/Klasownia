import { For } from "solid-js";
import { TeamRosters } from "../teams/rosters.tsx";
import { FinalScore } from "../gramy/courts.tsx";
import { Fixtures, isSingleMatch } from "../gramy/game.tsx";
import { standings, makeSchedule } from "../gramy/schedule.ts";
import { activityProgress, type Activity, type ActivityTool } from "./model.ts";
import type { Picker, Team, Tournament } from "../../app/workspace-schema.ts";
import { displayNames } from "../participants/names.ts";

/** Inspect a saved activity without activating its clocks or changing attendance. */
export function ActivityDetails(props: { record: Activity; tool: ActivityTool }) {
  const { record, tool } = props;
  const { data, roster } = record;
  const students = roster?.students || [];
  const names = displayNames(students);
  const game = tool === "gramy" ? (data as Tournament) : null;
  const picker = tool === "losik" ? (data as Picker) : null;
  const final = game?.stage === "finished" && isSingleMatch(game) ? game : null;
  const teams =
    final?.matches[0].teams ?? (tool === "losik" ? [] : (data as { teams: Team[] }).teams);
  const matches = game ? (game.stage === "setup" ? makeSchedule(game) : game.matches) : [];
  const table = game && !final ? standings(game) : [];
  return (
    <div class="stack">
      <p class="muted">
        {[roster?.label, activityProgress(tool, record)].filter(Boolean).join(" / ")}
      </p>
      {final && <FinalScore game={final} />}
      {(final ? teams.some((team) => team.members.length) : teams.length > 0) && (
        <section data-testid="lesson-teams">
          <h3>Składy drużyn</h3>
          <TeamRosters teams={teams} />
        </section>
      )}
      {game && !final && matches.length > 0 && (
        <Fixtures game={game} matches={matches} live={game.stage !== "setup"} history />
      )}
      {table.length > 0 && (
        <section data-testid="game-standings">
          <h3>Tabela</h3>
          <ol>
            <For each={table}>
              {(team) => (
                <li>
                  {team.name} / {team.points} pkt
                </li>
              )}
            </For>
          </ol>
        </section>
      )}
      {picker && (
        <section>
          <h3>{picker.mode === "queue" ? "Kolejka" : "Wylosowani"}</h3>
          <p>
            {(picker.mode === "queue" ? picker.queue : picker.drawn)
              .map((id) => names.get(id))
              .filter(Boolean)
              .join(", ") || "Brak osób"}
          </p>
          {picker.mode === "queue" && !!picker.served.length && (
            <p>
              Po swojej kolejce:{" "}
              {picker.served
                .map((id) => names.get(id))
                .filter(Boolean)
                .join(", ")}
            </p>
          )}
        </section>
      )}
      {students.length > 0 && (
        <details>
          <summary>Lista uczestników ({students.length})</summary>
          <ul>
            <For each={students}>
              {(person) => (
                <li>
                  {names.get(person.id)}
                  {roster?.excluded.includes(person.id) && " (nieob.)"}
                </li>
              )}
            </For>
          </ul>
        </details>
      )}
    </div>
  );
}
