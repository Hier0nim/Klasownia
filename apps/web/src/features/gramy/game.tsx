import "./setup.css";
import { For, createEffect, createMemo } from "solid-js";
import { Button, Stepper } from "../../ui/controls.tsx";
import { Illustration } from "../../ui/art.tsx";
import { Panel } from "../../ui/patterns.tsx";
import { TeamRosters } from "../teams/rosters.tsx";
import { RosterSelect } from "../classes/roster-select.tsx";
import { Courts, FinalScore } from "./courts.tsx";
import { courtLineup } from "./session.ts";
import { makeSchedule, scheduleSummary, standings } from "./schedule.ts";
import { teamPaint } from "../teams/team-colors.ts";
import type { createGameCommands, GameSetting } from "./commands.tsx";
import type {
  Fixture,
  Roster,
  SavedClass,
  Student,
  Tournament,
} from "../../app/workspace-schema.ts";

function gameRosterChoices(classes: SavedClass[], roster: Roster) {
  const choices: { id: string; name: string }[] = classes.filter(
    (entry) => !entry.archived || entry.id === roster.classId,
  );
  if (roster.classId && !choices.some((entry) => entry.id === roster.classId))
    choices.push({ id: roster.classId, name: roster.label });
  return choices;
}

/** Limits are in courts for courts and minutes for the other three fields. */
const settings = [
  ["courts", "Liczba boisk", 1, 12],
  ["duration", "Limit czasu (min)", 1, 240],
  ["minutes", "Czas meczu (min)", 1, 90],
  ["change", "Przerwa (min)", 0, 30],
] as const;
export type GameCommands = ReturnType<typeof createGameCommands> & {
  rename: (name: string) => boolean;
  selectClass: (classId: string) => void;
  editTeams: () => void;
  requestTeams: () => void;
  quickMatch: () => void;
  newGame: () => void;
  replay: () => void;
};
type GameProps = {
  game: Tournament;
  sharedLists: boolean;
  classes: SavedClass[];
  roster: Roster;
  changed: boolean;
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
  students?: readonly Student[];
  live?: boolean;
  history?: boolean;
  correctScore?: (index: number) => void;
}) {
  const students = createMemo(() => [
    ...(props.students ?? []),
    ...props.game.teams.flatMap((team) => team.members),
    ...props.matches.flatMap((match) => match.teams?.flatMap((team) => team.members) ?? []),
  ]);
  return (
    <details
      class="panel details-only game-disclosure fixture-list"
      id="game-plan"
      data-testid="game-plan"
    >
      <summary data-testid="game-plan-toggle">
        Plan meczów <span class="muted">({props.matches.length})</span>
      </summary>
      <ul class="rows">
        <For each={props.matches}>
          {(match, index) => (
            <li class="kl-row" data-testid="game-fixture">
              <div class="schedule-name">
                <strong>
                  <span data-testid="match-home-name">
                    {(match.teams?.[0] ?? props.game.teams[match.a]).name}
                  </span>{" "}
                  –{" "}
                  <span data-testid="match-away-name">
                    {(match.teams?.[1] ?? props.game.teams[match.b]).name}
                  </span>
                </strong>
                <p class="muted">{fixtureStatus(match, props.game.stage, props.live)}</p>
                {props.history && (
                  <details>
                    <summary data-testid="match-rosters-toggle">Składy meczu</summary>
                    <TeamRosters
                      teams={match.teams || [props.game.teams[match.a], props.game.teams[match.b]]}
                      students={students()}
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
  const single = () => game.teams.length === 2;
  const visibleSettings = createMemo(() =>
    single() ? settings.filter(([key]) => key === "minutes") : settings,
  );
  const title = () =>
    single()
      ? "Pojedynczy mecz"
      : matches().length === (game.teams.length * (game.teams.length - 1)) / 2
        ? "Każdy z każdym"
        : "Krótka rotacja";
  /** Recalculate for valid edits. @param key Setting to change. @param input Edited number field. */
  function update(key: GameSetting, input: HTMLInputElement) {
    if (!input.checkValidity()) return;
    if (!props.commands.setSetting(key, input.valueAsNumber)) input.valueAsNumber = game[key];
  }
  return (
    <div class="columns game-setup">
      <aside class="stack setup">
        <details class="game-meta game-disclosure panel">
          <summary data-testid="game-meta-toggle">Nazwa i klasa</summary>
          <div class="game-fields">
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
              onInput={(event) => {
                if (!props.commands.rename(event.currentTarget.value))
                  event.currentTarget.value = props.draftName;
              }}
            />
            <label class="kl-label" for="tournament-class">
              Klasa
            </label>
            <RosterSelect
              id="tournament-class"
              testId="game-class"
              empty="Bez przypisanej klasy"
              selected={props.roster.classId}
              options={gameRosterChoices(props.classes, props.roster)}
              onPick={(requested, field) => {
                // The old class still owns the lineup until a confirmed save succeeds.
                field.value = props.roster.classId;
                props.commands.selectClass(requested);
              }}
            />
            {props.sharedLists && !game.teams.length && (
              <div class="kl-actions">
                <Button
                  variant="text"
                  data-action="paste"
                  data-tool="gramy"
                  data-testid="roster-paste"
                >
                  Nowa lista
                </Button>
                {!!props.roster.students.length && (
                  <Button
                    variant="text"
                    data-action="participants"
                    data-tool="gramy"
                    data-testid="attendance-open"
                  >
                    Obecność
                  </Button>
                )}
                {props.classes.some(
                  (entry) => entry.id === props.roster.classId && entry.scope === "quick",
                ) && (
                  <Button variant="text" data-action="name-list" data-tool="gramy">
                    Nazwij listę
                  </Button>
                )}
                {props.classes.some(
                  (entry) => entry.id === props.roster.classId && !!entry.scope,
                ) && (
                  <>
                    <Button variant="text" data-action="edit-roster" data-tool="gramy">
                      Edytuj listę
                    </Button>
                    <Button variant="text" data-action="save-roster-class" data-tool="gramy">
                      Zapisz jako klasę
                    </Button>
                  </>
                )}
              </div>
            )}
            {props.classes.some(
              (entry) => entry.id === props.roster.classId && !entry.archived && !entry.scope,
            ) && (
              <Button
                variant="text"
                data-action="edit-roster"
                data-testid="roster-edit"
                data-tool="gramy"
              >
                Edytuj klasę
              </Button>
            )}
            {props.changed && !game.teams.length && (
              <Button data-action="refresh-roster" data-testid="roster-refresh" data-tool="gramy">
                Odśwież listę klasy
              </Button>
            )}
          </div>
        </details>
        {game.teams.length > 0 ? (
          <Panel
            title="Drużyny"
            action={
              <Button
                variant="text"
                aria-label="Edytuj drużyny"
                id="game-edit-teams"
                data-testid="game-edit-teams"
                onClick={props.commands.editTeams}
              >
                Edytuj
              </Button>
            }
          >
            <div class="sides">
              <For each={game.teams}>
                {(team, index) => (
                  <span
                    class="team-label"
                    data-testid="game-team"
                    style={{ "--team-paint": teamPaint(team.color ?? index()) }}
                  >
                    {team.name}
                    {!!team.members.length && (
                      <small title="Obecni">({team.members.filter((p) => !p.absent).length})</small>
                    )}
                  </span>
                )}
              </For>
            </div>
          </Panel>
        ) : (
          <Panel title="Jak chcesz zagrać?">
            <div class="game-paths">
              <Button
                variant="primary"
                id="game-quick"
                data-testid="game-quick"
                onClick={props.commands.quickMatch}
              >
                Szybki mecz
              </Button>
              <p class="muted">Dwie drużyny bez listy zawodników.</p>
              <Button data-testid="game-draw-teams" onClick={props.commands.requestTeams}>
                Wylosuj składy
              </Button>
              <Button
                id="game-edit-teams"
                data-testid="game-edit-teams"
                onClick={props.commands.editTeams}
              >
                Dodaj drużyny
              </Button>
            </div>
          </Panel>
        )}
        {game.teams.length > 1 && (
          <Panel title="Plan gry">
            <form
              id="game-settings-form"
              ref={settingsForm}
              onSubmit={(event) => event.preventDefault()}
            >
              <For each={visibleSettings()}>
                {([key, label, min, max]) => (
                  <Stepper
                    id={"game-" + key}
                    label={label}
                    min={min}
                    max={max}
                    value={game[key]}
                    update={(field) => update(key, field)}
                  />
                )}
              </For>
              {!single() && game.courts > Math.floor(game.teams.length / 2) && (
                <p class="kl-hint">
                  Boiska w użyciu: {Math.floor(game.teams.length / 2)} z {game.courts}.
                </p>
              )}
              <label class="kl-choice">
                <input
                  type="checkbox"
                  checked={game.score}
                  onChange={(event) => {
                    if (!props.commands.setScoring(event.currentTarget.checked))
                      event.currentTarget.checked = game.score;
                  }}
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
              <div class="first-games" role="group" aria-label="Pierwsze mecze">
                <For
                  each={matches()
                    .filter((match) => match.slot === 1)
                    .slice(0, 3)}
                >
                  {(match) => (
                    <div>
                      <strong>{game.teams[match.a].name}</strong>
                      <span>vs</span>
                      <strong>{game.teams[match.b].name}</strong>
                    </div>
                  )}
                </For>
              </div>
              <p aria-live="polite" data-testid="game-preview">
                {single() ? game.minutes + " min" : scheduleSummary(matches(), game)}
              </p>
              <Button
                variant="primary"
                data-testid="game-start"
                onClick={() => props.commands.start(settingsForm)}
              >
                {single() ? "Przejdź do meczu" : "Przejdź do meczów"}
              </Button>
            </>
          ) : (
            <>
              <Illustration tool="gramy" />
              <h2>Zaplanuj mecze</h2>
              <p>
                {game.teams.length
                  ? "Skróć mecz albo zwiększ czas na grę."
                  : "Dodaj drużyny albo wylosuj składy."}
              </p>
            </>
          )}
        </section>
        {!single() && !!matches().length && (
          <Fixtures game={game} matches={matches()} students={props.roster.students} />
        )}
        {game.teams.length > 0 && (
          <Button
            class="change-game"
            variant="text"
            data-testid="game-new"
            onClick={props.commands.newGame}
          >
            Nowe rozgrywki
          </Button>
        )}
      </div>
    </div>
  );
}

/** Switch from the setup form to the court view when the tournament starts. */
export function Game(props: GameProps) {
  return <>{props.game.stage === "setup" ? <Setup {...props} /> : <LiveGame {...props} />}</>;
}

/** A short tournament can also have one fixture, but still needs a table. */
export function isSingleMatch(game: Tournament) {
  return game.teams.length === 2 && game.matches.length === 1;
}

/** Display the courts and results without remounting on a score or clock change. @param props Current tournament. */
function LiveGame(props: GameProps) {
  const game = props.game;
  const editableTeams = () =>
    !props.sharedLists ||
    (game.teams.every((team) => team.teamId) &&
      new Set(game.teams.map((team) => team.teamId)).size === game.teams.length);
  const paused = () => game.stage === "paused";
  const finished = () => game.stage === "finished";
  const single = () => isSingleMatch(game);
  const table = createMemo(() => (single() ? [] : standings(game)));
  const lineup = createMemo(() => courtLineup(game));
  return (
    <div class="stack game-session">
      <section class="game-round">
        <div class="round-heading">
          <div>
            <h2>
              {finished() ? (
                single() ? (
                  "Mecz zakończony"
                ) : (
                  "Rozgrywki zakończone"
                )
              ) : paused() ? (
                "Rozgrywki wstrzymane"
              ) : (
                <>
                  <span class="board-hide">{single() ? "Mecz" : "Mecze"}</span>
                  <span class="game-board-name">{props.name || "Mecze"}</span>
                </>
              )}
            </h2>
            {!single() && (
              <p class="muted" data-testid="game-progress">
                Rozegrane mecze: {game.matches.filter((match) => match.done).length} z{" "}
                {game.matches.length}
              </p>
            )}
          </div>
          <div class="kl-actions stage-actions">
            {finished() ? (
              <div class="game-again">
                <Button variant="primary" data-testid="game-new" onClick={props.commands.newGame}>
                  Nowe rozgrywki
                </Button>
                <Button data-testid="game-replay" onClick={props.commands.replay}>
                  Graj ponownie
                </Button>
              </div>
            ) : (
              <>
                <Button
                  id="game-pause-toggle"
                  data-testid={paused() ? "game-resume" : "game-pause"}
                  variant={paused() ? "primary" : "text"}
                  onClick={props.commands.toggleGame}
                  title={paused() ? undefined : "Wstrzymaj zegary na wszystkich boiskach"}
                >
                  {paused()
                    ? "Wznów grę"
                    : lineup().length > 1
                      ? "Wstrzymaj wszystkie"
                      : "Wstrzymaj grę"}
                </Button>
                {!paused() &&
                  (editableTeams() ? (
                    <Button
                      variant="text"
                      class="board-hide"
                      data-testid="game-edit-teams"
                      onClick={props.commands.editTeams}
                    >
                      Edytuj drużyny
                    </Button>
                  ) : (
                    <span class="muted board-hide">
                      W tych rozgrywkach ze starszej kopii nie można zmieniać drużyn.
                    </span>
                  ))}
              </>
            )}
          </div>
        </div>
        {finished() ? (
          single() && <FinalScore game={game} />
        ) : (
          <Courts
            teams={game.teams}
            scored={game.score}
            paused={paused()}
            lineup={lineup()}
            now={props.now}
            commands={props.commands}
          />
        )}
      </section>
      {game.teams.some((team) => team.members.length) && (
        <details class="panel details-only game-disclosure" id="game-teams">
          <summary data-testid="game-teams-toggle">Składy drużyn</summary>
          <TeamRosters teams={game.teams} students={props.roster.students} />
        </details>
      )}
      {!single() && (
        <Fixtures
          matches={game.matches}
          game={game}
          students={props.roster.students}
          live
          history
          correctScore={finished() ? undefined : props.commands.correctScore}
        />
      )}
      {!!table().length && (
        <section data-testid="game-standings" class={"panel" + (finished() ? "" : " details-only")}>
          <h2>Tabela</h2>
          <ol class="rows">
            <For each={table()}>
              {(team, index) => (
                <li class="kl-row">
                  <span>
                    <span class="queue-number">{index() + 1}</span>
                    <span data-testid="standing-name">{team.name}</span>
                  </span>
                  <span>
                    <span data-testid="standing-points">{team.points}</span> pkt · Mecze:{" "}
                    {team.played}
                  </span>
                </li>
              )}
            </For>
          </ol>
        </section>
      )}
      {!finished() && !single() && (
        <div class="details-only">
          <Button variant="text" data-testid="game-finish" onClick={props.commands.finishGame}>
            Zakończ grę
          </Button>
        </div>
      )}
    </div>
  );
}
