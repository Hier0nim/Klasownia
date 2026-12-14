import "./courts.css";
import type { CourtPosition } from "./session.ts";
import type { Team } from "../../app/workspace-schema.ts";
import { For, Show, createMemo, flush, untrack } from "solid-js";
import { Button } from "../../ui/controls.tsx";
import { formatTime, secondsLeft } from "../cyk/clock.ts";
import { teamPaint } from "../teams/team-colors.ts";
import type { createGameCommands } from "./commands.tsx";

function ScoreTile(props: {
  team: Team;
  teamIndex: number;
  score: number;
  scored: boolean;
  paused: boolean;
  adjust: (delta: -1 | 1) => void;
}) {
  return (
    <div
      class="court-team"
      style={{ "--team-paint": teamPaint(props.team.color ?? props.teamIndex) }}
    >
      <strong>{props.team.name}</strong>
      {props.scored && (
        <>
          <span class="court-tally" data-testid="court-tally">
            {props.score}
          </span>
          <div class="court-score-actions" hidden={props.paused}>
            <Button
              onClick={() => props.adjust(-1)}
              aria-label={"Odejmij punkt: " + props.team.name}
              title="Odejmij punkt"
              disabled={!props.score || props.paused}
            >
              −
            </Button>
            <Button
              data-testid="court-add-point"
              onClick={() => props.adjust(1)}
              aria-label={"Dodaj punkt: " + props.team.name}
              title="Dodaj punkt"
              disabled={props.paused}
            >
              +
            </Button>
          </div>
        </>
      )}
    </div>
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
  return (
    <div class="court-grid">
      <For each={props.lineup} keyed={(position) => position.court}>
        {(position) => <Court {...props} position={position()} />}
      </For>
    </div>
  );
}

/** Update the fixture inside a stable court card. @param props Current assignment and clock readers. */
function Court(props: CourtProps & { position: CourtPosition }) {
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
      data-fixture={
        props.position.match
          ? `${index()}:${props.position.match.a}:${props.position.match.b}`
          : undefined
      }
      aria-label={"Boisko " + court}
    >
      <div class="court-head">
        <h3>Boisko {court}</h3>
        <Show when={props.position.match} keyed>
          {(match) => (
            <time id={"game-" + index() + "-clock"} role="timer">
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
          const timeLeft = createMemo(() => Boolean(match.clock.ends || match.clock.left));
          return (
            <>
              {!match.started && <p class="court-next">Następny mecz</p>}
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
