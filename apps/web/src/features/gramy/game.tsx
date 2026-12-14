import { For, createEffect, createMemo } from "solid-js";
import { Button } from "../../ui/controls.tsx";
import { Panel, ToolMark } from "../../ui/patterns.tsx";
import { TeamRosters } from "../teams/rosters.tsx";
import { Courts } from "./courts.tsx";
import { courtLineup } from "./session.ts";
import { makeSchedule, scheduleSummary, standings } from "./schedule.ts";
import { teamPaint } from "../teams/team-colors.ts";
import type { createGameCommands, GameSetting } from "./commands.tsx";
import type { Fixture, Roster, SavedClass, Tournament } from "../../app/workspace-schema.ts";

/** Limits are in courts for courts and minutes for the other three fields. */
const settings = [
  ["courts", "Liczba boisk", 1, 12],
  ["duration", "Czas na grę (min)", 1, 240],
  ["minutes", "Czas meczu (min)", 1, 90],
  ["change", "Przerwa między meczami (min)", 0, 30],
] as const;
export type GameCommands = ReturnType<typeof createGameCommands> & {
  rename: (name: string) => void;
  selectClass: (classId: string) => void;
  editTeams: () => void;
  requestTeams: () => void;
  newGame: () => void;
};
type GameProps = {
  game: Tournament;
  classes: SavedClass[];
  roster: Roster;
  draftName: string;
  name?: string;
  commands: GameCommands;
  now: () => number;
};

function fixtureStatus(match: Fixture, stage: Tournament["stage"], live = false) {
  const court = " / boisko " + match.court;
  if (!live) return "Runda " + match.slot + court;
  if (match.done) return "Rozegrany" + court;
  if (match.started) return (stage === "live" ? "W toku" : "Przerwany") + court;
  return stage === "finished" ? "Nierozegrany" : "Oczekuje";
}

/** Show the schedule and recorded results. Saved history can omit score editing. */
export function Fixtures(props: {
  matches: Fixture[];
  game: Tournament;
  live?: boolean;
  history?: boolean;
  correctScore?: (index: number) => void;
}) {
  return (
    <details class="panel details-only fixture-list" id="game-plan" data-testid="game-plan">
      <summary data-testid="game-plan-toggle">
        Plan meczów <span class="muted">({props.matches.length})</span>
      </summary>
      <ul class="rows">
        <For each={props.matches}>
          {(match, index) => (
            <li class="kl-row">
              <div class="schedule-name">
                <strong>
                  {(match.teams?.[0] || props.game.teams[match.a]).name} –{" "}
                  {(match.teams?.[1] || props.game.teams[match.b]).name}
                </strong>
                <p class="muted">{fixtureStatus(match, props.game.stage, props.live)}</p>
                {props.history && (
                  <details>
                    <summary>Składy meczu</summary>
                    <TeamRosters
                      teams={match.teams || [props.game.teams[match.a], props.game.teams[match.b]]}
                    />
                  </details>
                )}
              </div>
              {(match.done || (props.game.score && match.started)) && (
                <div class="kl-actions">
                  <span class="chip" data-testid="match-result">
                    {props.game.score ? match.score.join(" : ") : "Rozegrany"}
                  </span>
                  {match.done && props.game.score && props.correctScore && (
                    <Button
                      variant="text"
                      data-testid="match-correct-score"
                      onClick={() => props.correctScore?.(index())}
                    >
                      Popraw wynik
                    </Button>
                  )}
                </div>
              )}
            </li>
          )}
        </For>
      </ul>
    </details>
  );
}

/** Keep the schedule preview in sync with valid setup fields. */
function Setup(props: GameProps) {
  const game = props.game;
  let nameInput!: HTMLInputElement;
  let settingsForm!: HTMLFormElement;
  createEffect(
    () => props.draftName,
    (name) => {
      if (nameInput.value.trim() !== name) nameInput.value = name;
    },
  );
  const matches = createMemo(() => makeSchedule(game));
  const title = () =>
    game.teams.length === 2
      ? "Pojedynczy mecz"
      : matches().length === (game.teams.length * (game.teams.length - 1)) / 2
        ? "Każdy z każdym"
        : "Krótka rotacja";
  function update(key: GameSetting, input: HTMLInputElement) {
    if (!input.checkValidity()) return;
    props.commands.setSetting(key, input.valueAsNumber);
  }
  return (
    <div class="columns">
      <aside class="stack setup">
        <Panel title="Rozgrywki">
          <label class="kl-label" for="tournament-name">
            Nazwa rozgrywek
          </label>
          <input
            ref={nameInput}
            id="tournament-name"
            data-testid="game-name"
            class="kl-field"
            maxlength="60"
            placeholder="Np. Siatkówka 7B"
            onInput={(event) => props.commands.rename(event.currentTarget.value)}
          />
          <label class="kl-label" for="tournament-class">
            Klasa
          </label>
          <select
            id="tournament-class"
            data-testid="game-class"
            class="kl-field"
            onChange={(event) => props.commands.selectClass(event.currentTarget.value)}
          >
            <option value="" selected={!props.roster.classId}>
              Bez przypisanej klasy
            </option>
            <For
              each={props.classes.filter(
                (entry) => !entry.archived || entry.id === props.roster.classId,
              )}
            >
              {(entry) => (
                <option value={entry.id} selected={entry.id === props.roster.classId}>
                  {entry.name}
                </option>
              )}
            </For>
            {props.roster.classId &&
              !props.classes.some((entry) => entry.id === props.roster.classId) && (
                <option selected value={props.roster.classId}>
                  {props.roster.label}
                </option>
              )}
          </select>
        </Panel>
        <Panel title="Drużyny">
          {!!game.teams.length && (
            <ul class="rows">
              <For each={game.teams}>
                {(team, index) => (
                  <li class="kl-row">
                    <strong
                      class="team-label"
                      data-testid="game-team"
                      style={{ "--team-paint": teamPaint(team.color ?? index()) }}
                    >
                      {team.name}
                    </strong>
                    {!!team.members.length && (
                      <span class="muted">
                        Obecni: {team.members.filter((person) => !person.absent).length}
                      </span>
                    )}
                  </li>
                )}
              </For>
            </ul>
          )}
          <div class="kl-actions">
            <Button
              variant={game.teams.length ? "text" : "primary"}
              onClick={props.commands.editTeams}
              data-testid="game-edit-teams"
            >
              {game.teams.length ? "Edytuj drużyny" : "Dodaj drużyny"}
            </Button>
            {!game.teams.length && (
              <Button onClick={props.commands.requestTeams} data-testid="game-draw-teams">
                Przejdź do Składów
              </Button>
            )}
          </div>
        </Panel>
        {game.teams.length > 1 && (
          <Panel title="Plan gry">
            <form
              id="game-settings-form"
              ref={settingsForm}
              onSubmit={(event) => event.preventDefault()}
            >
              <For each={settings}>
                {([key, label, min, max]) => (
                  <div class="game-setting">
                    <label class="kl-label" for={"game-" + key}>
                      {label}
                    </label>
                    <input
                      class="kl-field"
                      id={"game-" + key}
                      type="number"
                      min={min}
                      max={max}
                      required
                      value={game[key]}
                      onInput={(event) => update(key, event.currentTarget)}
                    />
                  </div>
                )}
              </For>
              <label class="kl-choice">
                <input
                  type="checkbox"
                  checked={game.score}
                  onChange={(event) => props.commands.setScoring(event.currentTarget.checked)}
                />{" "}
                Licz punkty
              </label>
            </form>
          </Panel>
        )}
      </aside>
      <div class="stack game-preview">
        <section
          class="instrument kl-activity"
          style={{ "--kl-activity-color": "var(--kl-paint-peach)" }}
        >
          {matches().length ? (
            <>
              <h2>{title()}</h2>
              <p>{scheduleSummary(matches(), game)}</p>
              <Button
                variant="primary"
                data-testid="game-start"
                onClick={() => props.commands.start(settingsForm)}
              >
                Rozpocznij grę
              </Button>
            </>
          ) : (
            <>
              <ToolMark tool="gramy" class="stage-mark" />
              <h2>Zaplanuj mecze</h2>
              <p>
                {game.teams.length
                  ? "Skróć mecz albo zwiększ czas na grę."
                  : "Dodaj drużyny albo wylosuj składy."}
              </p>
            </>
          )}
        </section>
        {!!matches().length && <Fixtures game={game} matches={matches()} />}
      </div>
    </div>
  );
}

/** Switch from the setup form to the court view when the tournament starts. */
export function Game(props: GameProps) {
  return <>{props.game.stage === "setup" ? <Setup {...props} /> : <LiveGame {...props} />}</>;
}

/** Display the courts and results without remounting on a score or clock change. @param props Current tournament. */
function LiveGame(props: GameProps) {
  const game = props.game;
  const paused = () => game.stage === "paused";
  const finished = () => game.stage === "finished";
  const table = createMemo(() => standings(game));
  const lineup = createMemo(() => courtLineup(game));
  return (
    <div class="stack">
      <section class="game-round">
        <div class="round-heading">
          <div>
            <h2>
              {finished() ? (
                "Rozgrywki zakończone"
              ) : paused() ? (
                "Rozgrywki wstrzymane"
              ) : (
                <>
                  <span class="board-hide">Mecze</span>
                  <span class="game-board-name">{props.name || "Mecze"}</span>
                </>
              )}
            </h2>
            <p class="muted">
              Rozegrane mecze: {game.matches.filter((match) => match.done).length} z{" "}
              {game.matches.length}
            </p>
          </div>
          <div class="kl-actions stage-actions">
            {finished() ? (
              <Button variant="text" onClick={props.commands.newGame}>
                Nowe rozgrywki
              </Button>
            ) : (
              <>
                <Button
                  id="game-pause-toggle"
                  data-testid={paused() ? "game-resume" : "game-pause"}
                  variant={paused() ? "primary" : "text"}
                  onClick={props.commands.toggleGame}
                  title={paused() ? undefined : "Wstrzymaj zegary na wszystkich boiskach"}
                >
                  {paused() ? "Wznów grę" : "Wstrzymaj grę"}
                </Button>
                {!paused() && (
                  <Button variant="text" class="board-hide" onClick={props.commands.editTeams}>
                    Edytuj drużyny
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {!finished() && (
          <>
            <Courts
              teams={game.teams}
              scored={game.score}
              paused={paused()}
              lineup={lineup()}
              now={props.now}
              commands={props.commands}
            />
          </>
        )}
      </section>
      <details class="panel details-only" id="game-teams">
        <summary>Składy drużyn</summary>
        <TeamRosters teams={game.teams} />
      </details>
      <Fixtures
        matches={game.matches}
        game={game}
        live
        history
        correctScore={finished() ? undefined : props.commands.correctScore}
      />
      {!!table().length && (
        <section class={"panel" + (finished() ? "" : " details-only")}>
          <h2>Tabela</h2>
          <ol class="rows">
            <For each={table()}>
              {(team, index) => (
                <li class="kl-row">
                  <span>
                    <span class="queue-number">{index() + 1}</span>
                    {team.name}
                  </span>
                  <span>
                    {team.points} pkt · Mecze: {team.played}
                  </span>
                </li>
              )}
            </For>
          </ol>
        </section>
      )}
      {!finished() && (
        <div class="details-only">
          <Button variant="text" onClick={props.commands.finishGame}>
            Zakończ grę
          </Button>
        </div>
      )}
    </div>
  );
}
