import "./courts.css";
import type { CourtPosition } from "./session.ts";
import type { Team, Tournament } from "../../app/workspace-schema.ts";
import { For, Show, createMemo, createSignal, flush, untrack } from "solid-js";
import { Button } from "../../ui/controls.tsx";
import { formatTime, secondsLeft } from "../cyk/clock.ts";
import { teamPaint } from "../teams/team-colors.ts";
import type { createGameCommands } from "./commands.tsx";

function ScoreTile(props: {
  team: Team;
  teamIndex: number;
  score: number;
  scored: boolean;
  paused?: boolean;
  adjust?: (delta: -1 | 1) => void;
}) {
  return (
    <div
      class="court-team"
      data-testid="court-team"
      style={{ "--team-paint": teamPaint(props.team.color ?? props.teamIndex) }}
    >
      <strong data-testid="court-team-name">{props.team.name}</strong>
      {props.scored && (
        <>
          <span
            class="court-tally"
            data-testid="court-tally"
            style={{ "--digits": String(props.score).length }}
          >
            {props.score}
          </span>
          {props.adjust && (
            <div class="court-score-actions" hidden={props.paused}>
              <Button
                data-testid="court-remove-point"
                onClick={() => props.adjust?.(-1)}
                aria-label={"Odejmij punkt: " + props.team.name}
                title="Odejmij punkt"
                disabled={!props.score || props.paused}
              >
                −
              </Button>
              <Button
                data-testid="court-add-point"
                onClick={() => props.adjust?.(1)}
                aria-label={"Dodaj punkt: " + props.team.name}
                title="Dodaj punkt"
                disabled={props.paused}
              >
                +
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Use the names and colours recorded when the single match ended. */
export function FinalScore(props: { game: Tournament }) {
  const match = () => props.game.matches[0];
  return (
    <section
      class="court-teams final-score"
      aria-label="Wynik meczu"
      data-testid="game-final-score"
    >
      <For each={[0, 1] as const}>
        {(side) => {
          const index = () => (side === 0 ? match().a : match().b);
          return (
            <ScoreTile
              team={match().teams?.[side] ?? props.game.teams[index()]}
              teamIndex={index()}
              score={match().score[side]}
              scored={props.game.score && match().done}
            />
          );
        }}
      </For>
      {!match().done && (
        <p class="muted" data-testid="game-no-result">
          Mecz bez wyniku.
        </p>
      )}
    </section>
  );
}

type CourtProps = {
  teams: Team[];
  scored: boolean;
  paused: boolean;
  now: () => number;
  commands: Pick<
    ReturnType<typeof createGameCommands>,
    "score" | "toggleClock" | "completeMatch" | "chooseMatch"
  >;
};

/** Render the current assignment for each court. @param props Tournament teams, assignments and current time. */
export function Courts(props: CourtProps & { lineup: CourtPosition[] }) {
  // Selection belongs to this view, never to the saved court assignments.
  const [selected, select] = createSignal(1);
  return (
    <>
      {props.lineup.length > 1 && (
        <div
          class="court-switch"
          data-testid="court-switch"
          role="group"
          aria-label="Wybierz boisko"
        >
          <For each={props.lineup} keyed={(position) => position.court}>
            {(position) => (
              <Button
                data-testid="court-switch-button"
                aria-pressed={selected() === position().court ? "true" : "false"}
                aria-controls={"court-" + position().court}
                onClick={() => select(position().court)}
              >
                Boisko <span data-testid="court-number">{position().court}</span>
                {(position().match?.clock.ends ?? 0) > props.now() && (
                  <span
                    class="court-running"
                    data-testid="court-running"
                    role="img"
                    aria-label="Zegar działa"
                  />
                )}
              </Button>
            )}
          </For>
        </div>
      )}
      <div class="court-grid">
        <For each={props.lineup} keyed={(position) => position.court}>
          {(position) => (
            <Court
              {...props}
              position={position()}
              selected={position().court === selected()}
              select={() => select(position().court)}
            />
          )}
        </For>
      </div>
    </>
  );
}

/** Update the fixture inside a stable court card. @param props Current assignment and clock readers. */
function Court(
  props: CourtProps & { position: CourtPosition; selected: boolean; select: () => void },
) {
  const court = untrack(() => props.position.court);
  const index = () => props.position.index ?? -1;
  const canChoose = () => props.position.choices?.some((choice) => choice !== index());
  const choiceAction = () => (props.position.match ? "Zmień mecz" : "Wybierz mecz");
  let card!: HTMLElement;
  /** After completion, focus the next match control or the main landmark. */
  function complete() {
    if (!props.commands.completeMatch(index(), court)) return;
    flush();
    (
      card.querySelector<HTMLElement>(`#court-clock-${court}, #court-match-picker-${court}`) ??
      card.closest("main")
    )?.focus({ preventScroll: true });
  }
  return (
    <article
      ref={card}
      class="court-card"
      data-testid="game-court"
      tabindex="-1"
      id={"court-" + court}
      data-court-card={court}
      data-selected={props.selected ? "true" : "false"}
      onFocusIn={props.select}
      data-fixture={
        props.position.match
          ? `${index()}:${props.position.match.a}:${props.position.match.b}`
          : undefined
      }
      aria-label={"Boisko " + court}
    >
      <div class="court-head">
        <h3>
          Boisko <span data-testid="court-number">{court}</span>
        </h3>
        <Show when={props.position.match} keyed>
          {(match) => (
            <time id={"game-" + index() + "-clock"} role="timer" data-testid="court-time">
              {formatTime(secondsLeft(match.clock, props.now()))}
            </time>
          )}
        </Show>
      </div>
      <Show
        when={props.position.match}
        keyed
        fallback={
          <p class="muted court-waiting">
            {canChoose() ? "Wolne boisko" : "Czeka na wolne drużyny"}
          </p>
        }
      >
        {(match) => {
          const timeLeft = createMemo(() => secondsLeft(match.clock, props.now()) > 0);
          return (
            <>
              {!match.started && props.teams.length > 2 && <p class="court-next">Następny mecz</p>}
              <div class="court-teams">
                <ScoreTile
                  team={props.teams[match.a]}
                  teamIndex={match.a}
                  score={match.score[0]}
                  scored={props.scored}
                  paused={props.paused}
                  adjust={(delta) => props.commands.score(index(), court, 0, delta)}
                />
                <ScoreTile
                  team={props.teams[match.b]}
                  teamIndex={match.b}
                  score={match.score[1]}
                  scored={props.scored}
                  paused={props.paused}
                  adjust={(delta) => props.commands.score(index(), court, 1, delta)}
                />
              </div>
              <div class="court-actions stage-actions" hidden={props.paused}>
                {timeLeft() ? (
                  <Button
                    id={"court-clock-" + court}
                    data-testid={match.clock.ends ? "court-pause-clock" : "court-start-clock"}
                    variant="primary"
                    onClick={() => props.commands.toggleClock(index(), court)}
                    title={
                      match.clock.ends
                        ? "Wstrzymaj zegar"
                        : match.started
                          ? "Wznów zegar"
                          : "Uruchom zegar"
                    }
                    disabled={props.paused}
                  >
                    {match.clock.ends
                      ? "Wstrzymaj"
                      : match.clock.left === match.clock.seconds
                        ? "Start"
                        : "Wznów"}
                  </Button>
                ) : (
                  <strong role="status" data-testid="court-expired">
                    Czas minął
                  </strong>
                )}
                <Button
                  data-testid="court-finish-match"
                  onClick={complete}
                  title={props.scored ? "Zapisz wynik i zwolnij boisko" : "Zwolnij boisko"}
                  disabled={props.paused}
                >
                  Zakończ mecz
                </Button>
              </div>
            </>
          );
        }}
      </Show>
      {!props.paused && canChoose() && (
        <Button
          id={"court-match-picker-" + court}
          class="court-match-picker"
          data-testid="court-pick-match"
          variant="text"
          onClick={() => props.commands.chooseMatch(court, choiceAction())}
          title="Pokaż mecze, które mogą się teraz odbyć"
        >
          {choiceAction()}
        </Button>
      )}
    </article>
  );
}
