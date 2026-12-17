import type { MatchAction } from "../sync/replica/commands.ts";
import { For } from "solid-js";
import { maxMatchScore, type Tournament } from "../../app/workspace-schema.ts";
import type { ConfirmAction, OpenDialog } from "../../ui/controls.tsx";
import { Field } from "../../ui/patterns.tsx";
import { toggleClock } from "../cyk/clock.ts";
import { makeSchedule } from "./schedule.ts";
import {
  availableMatches,
  canPlayOn,
  chooseMatch,
  courtLineup,
  finishMatch,
  pauseGameClocks,
  resumeGameClocks,
} from "./session.ts";

export type GameSetting = "courts" | "duration" | "minutes" | "change";

/** The workspace dialog can focus a replacement control after a successful save. */
type GameDialog = (
  ...args: [...Parameters<OpenDialog>, scope?: "workspace", options?: { focusAfterSave: string }]
) => void;

/** Connect the tournament controls to the active saved game.
 * @param active Read the active tournament. @param ui Save and show dialogs.
 */
export function createGameCommands(
  active: () => Tournament,
  ui: {
    localOnly: () => boolean;
    commit: (action?: MatchAction) => void;
    openDialog: GameDialog;
    confirm: ConfirmAction;
  },
) {
  /** Apply an action that starts a match on its assigned court.
   * @param index Fixture index. @param court Court number. @param apply Score or clock change.
   */
  function play(
    index: number,
    court: number,
    apply: (match: Tournament["matches"][number]) => void,
    action?: MatchAction,
  ) {
    const game = active();
    if (game.stage !== "live" || !canPlayOn(game.matches, index, court)) return;
    const match = game.matches[index];
    if (
      ((action?.kind === "startMatch" && match.started) ||
        (action?.kind === "score" && !match.started)) &&
      !ui.localOnly()
    )
      return;
    match.court = court;
    match.started = true;
    apply(match);
    ui.commit(action);
  }

  return {
    /** Save one validated setting. @param setting Field name. @param value New value. */
    setSetting(setting: GameSetting, value: number) {
      if (!ui.localOnly()) return false;
      active()[setting] = value;
      ui.commit();
      return true;
    },
    /** Set whether points are recorded. @param enabled Scoring preference. */
    setScoring(enabled: boolean) {
      if (!ui.localOnly()) return false;
      active().score = enabled;
      ui.commit();
      return true;
    },
    /** Start with a valid schedule. @param form Game settings form. */
    start(form: HTMLFormElement) {
      if (!form.reportValidity() || !ui.localOnly()) return;
      const game = active();
      game.matches = makeSchedule(game);
      if (!game.matches.length) return;
      game.courtChoices = {};
      game.stage = "live";
      ui.commit();
    },
    /** Start or pause one match clock. @param index Fixture index. @param court Court number. */
    toggleClock(index: number, court: number) {
      play(index, court, (match) => toggleClock(match.clock), { kind: "startMatch", index, court });
    },
    /** Adjust a score within the saved integer range.
     * @param index Fixture index. @param court Court number. @param side Team side. @param delta Point change.
     */
    score(index: number, court: number, side: 0 | 1, delta: -1 | 1) {
      play(
        index,
        court,
        (match) => {
          match.score[side] = Math.min(maxMatchScore, Math.max(0, match.score[side] + delta));
        },
        { kind: "score", index, side, delta },
      );
    },
    /** Return true only for immediate completion, not a pending confirmation.
     * @param index Fixture index. @param court Court number. */
    completeMatch(index: number, court: number) {
      const game = active();
      const match = game.matches[index];
      if (match && !match.started) {
        if (game.stage !== "live" || !canPlayOn(game.matches, index, court)) return false;
        const teams = `${game.teams[match.a].name} i ${game.teams[match.b].name}`;
        const outcome = game.score
          ? "Zapiszesz wynik 0 : 0."
          : "Mecz zostanie oznaczony jako rozegrany.";
        ui.openDialog(
          "Zakończyć nierozpoczęty mecz?",
          () => <p>{`${teams}. ${outcome}`}</p>,
          "Zakończ mecz",
          (_, draft) =>
            finishMatch(draft.game, index, court) ? "" : "Ten mecz nie jest już dostępny.",
          "workspace",
          { focusAfterSave: `#court-clock-${court}, #court-match-picker-${court}` },
        );
        return false;
      }
      if (!finishMatch(game, index, court)) return false;
      ui.commit({ kind: "finishMatch", index, court });
      return true;
    },
    /** Offer playable matches for a court. @param court Court number. @param action Label of the button that opened the dialog. */
    chooseMatch(court: number, action: string) {
      const game = active();
      const current = courtLineup(game).find((entry) => entry.court === court);
      const choices = availableMatches(game.matches, court);
      if (game.stage !== "live" || !current || !choices.length) return;
      const selected = current.index ?? choices[0];
      let currentChoice: HTMLLabelElement | undefined;
      ui.openDialog(
        "Boisko " + court,
        () => (
          <fieldset class="match-choices" data-testid="court-match-list">
            <legend>Wybierz mecz</legend>
            <For each={choices}>
              {(index) => {
                const { a, b } = game.matches[index];
                return (
                  <label
                    class="kl-choice"
                    data-testid="court-match-choice"
                    ref={(row) => {
                      if (index === selected) currentChoice = row;
                    }}
                  >
                    <input
                      type="radio"
                      name="court-match"
                      data-testid="court-match"
                      value={index}
                      checked={index === selected}
                      autofocus={index === selected}
                      required
                    />
                    <span>
                      <span data-testid="match-home-name">{game.teams[a].name}</span> –{" "}
                      <span data-testid="match-away-name">{game.teams[b].name}</span>
                    </span>
                  </label>
                );
              }}
            </For>
          </fieldset>
        ),
        action,
        (data, draft) =>
          chooseMatch(draft.game, court, Number(data.get("court-match")))
            ? ""
            : "Ten mecz nie jest już dostępny.",
      );
      // Phones focus the dialog heading, even when the current pairing is below the fold.
      currentChoice?.scrollIntoView({ block: "nearest" });
    },
    /** Edit the score of a completed match. @param index Fixture index. */
    correctScore(index: number) {
      const game = active();
      const match = game.matches[index];
      const [home, away] = match.teams ?? [game.teams[match.a], game.teams[match.b]];
      ui.openDialog(
        "Popraw wynik",
        () => (
          <div class="field-pair">
            <Field id="home-score" label={home.name}>
              <input
                class="kl-field"
                id="home-score"
                data-testid="match-home-score"
                name="home-score"
                type="number"
                value={match.score[0]}
                required
                min="0"
                max={maxMatchScore}
              />
            </Field>
            <Field id="away-score" label={away.name}>
              <input
                class="kl-field"
                id="away-score"
                data-testid="match-away-score"
                name="away-score"
                type="number"
                value={match.score[1]}
                required
                min="0"
                max={maxMatchScore}
              />
            </Field>
          </div>
        ),
        "Zapisz wynik",
        (data, draft) => {
          const score: typeof match.score = [
            Number(data.get("home-score") || NaN),
            Number(data.get("away-score") || NaN),
          ];
          if (
            !score.every((value) => Number.isInteger(value) && value >= 0 && value <= maxMatchScore)
          ) {
            return (
              "Wynik musi być liczbą całkowitą od 0 do " +
              maxMatchScore.toLocaleString("pl-PL") +
              "."
            );
          }
          draft.game.matches[index].score = score;
          return "";
        },
      );
    },
    /** Pause or resume the tournament and its running clocks. */
    toggleGame() {
      if (!ui.localOnly()) return;
      const game = active();
      if (game.stage === "paused") {
        resumeGameClocks(game);
        game.stage = "live";
      } else {
        pauseGameClocks(game, true);
        game.stage = "paused";
      }
      ui.commit();
    },
    /** Confirm ending the tournament while retaining its schedule and results. */
    finishGame() {
      const game = active();
      ui.confirm(
        "Zakończ grę",
        "Zapiszemy rozegrane mecze i wyniki. Pozostałe mecze zostaną w planie.",
        "Zakończ grę",
        (draft) => {
          pauseGameClocks(draft.game);
          draft.game.stage = "finished";
        },
      );
    },
  };
}
