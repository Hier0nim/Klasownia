import { Game, type GameCommands } from "../features/gramy/game.tsx";
import { Timer } from "../features/cyk/timer.tsx";
import type { createTimerCommands } from "../features/cyk/commands.ts";
import { render } from "@solidjs/web";
import { For, createMemo, createStore, reconcile } from "solid-js";
import { formatTime, secondsLeft } from "../features/cyk/clock.ts";
import { Illustration } from "../ui/art.tsx";
import { PageHeading } from "../ui/patterns.tsx";
import type { ToolNavigation } from "./navigation.ts";
import { tools, type Tool } from "./tools.ts";
import { Classes, type ClassActions } from "../features/classes/views.tsx";
import type { Clock, SavedClass, Tournament } from "./workspace-schema.ts";
import { Division } from "../features/teams/division.tsx";
import { Picker } from "../features/losik/picker.tsx";

type HomeSnapshot = { tool: "home"; clock: Clock; stage: Tournament["stage"] };

/** Show accepted activity state without opening a lesson or starting another clock. */
function Launcher(props: { state: HomeSnapshot; now: () => number }) {
  const keys: Tool[] = ["losik", "sklady", "gramy", "cyk", "ocenomat", "klasy"];
  const remaining = createMemo(() => {
    const clock = props.state.clock;
    return clock.ends ? secondsLeft(clock, props.now()) : 0;
  });
  return (
    <>
      <h1 class="kl-title launcher-title" data-testid="launcher-heading">
        Narzędzia
      </h1>
      <nav class="tool-grid" data-testid="launcher" aria-label="Narzędzia lekcyjne">
        <For each={keys}>
          {(key) => {
            const [name, description] = tools[key];
            return (
              <a
                class="tile kl-focus"
                data-tool={key}
                data-testid={"launch-" + key}
                href={"#/" + key}
              >
                <Illustration tool={key} />
                <svg
                  class="tile-arrow"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14m-6-6 6 6-6 6" />
                </svg>
                <span class="tile-body">
                  <strong>{name}</strong>
                  {key === "cyk" && remaining() > 0 ? (
                    <span class="activity-note">
                      Trwa{" "}
                      <span data-testid="countdown">
                        {formatTime(remaining()).replace(/^0/, "")}
                      </span>
                    </span>
                  ) : key === "gramy" && props.state.stage === "live" ? (
                    <span class="activity-note" data-testid="game-live">
                      Wróć do gry
                    </span>
                  ) : key === "gramy" && props.state.stage === "paused" ? (
                    <span class="activity-note" data-testid="game-paused">
                      Gra wstrzymana
                    </span>
                  ) : (
                    <small>{description}</small>
                  )}
                </span>
              </a>
            );
          }}
        </For>
      </nav>
    </>
  );
}

type Heading = { board?: boolean; library?: string; name?: string };
type ActivitySnapshot = Heading &
  (
    | ({ tool: "losik" } & Omit<Parameters<typeof Picker>[0], "setMode">)
    | ({ tool: "sklady" } & Omit<Parameters<typeof Division>[0], "configure">)
    | ({ tool: "gramy" } & Omit<Parameters<typeof Game>[0], "commands" | "now">)
    | ({ tool: "cyk" } & Omit<Parameters<typeof Timer>[0], "commands" | "now">)
  );
export type RouteSnapshot = HomeSnapshot | { tool: "klasy" } | ActivitySnapshot;

type RouteCallbacks = {
  navigation: ToolNavigation;
  now: () => number;
  classes: ClassActions;
  classList: () => SavedClass[];
  game: GameCommands;
  timer: ReturnType<typeof createTimerCommands>;
  configureGroups: Parameters<typeof Division>[0]["configure"];
  setPickerMode: Parameters<typeof Picker>[0]["setMode"];
};

/** Mount the view for a fixed tool. @param props Current snapshot and callbacks. */
function RouteView(props: { state: RouteSnapshot; callbacks: RouteCallbacks }) {
  const state = props.state;
  const { now, game, timer } = props.callbacks;
  switch (state.tool) {
    case "home":
      return <Launcher state={state} now={now} />;
    case "klasy":
      return <Classes classes={props.callbacks.classList()} actions={props.callbacks.classes} />;
    case "losik":
      return <Picker {...state} setMode={props.callbacks.setPickerMode} />;
    case "sklady":
      return <Division {...state} configure={props.callbacks.configureGroups} />;
    case "gramy":
      return <Game {...state} commands={game} now={now} />;
    case "cyk":
      return <Timer {...state} commands={timer} now={now} />;
  }
}

/** Mount a route and update its displayed records in place.
 * @param host Route container. @param initial Plain snapshot. @param callbacks Workspace actions and clock.
 */
export function mountRoute(host: HTMLElement, initial: RouteSnapshot, callbacks: RouteCallbacks) {
  const tool = initial.tool;
  const [props, setProps] =
    initial.tool === "klasy"
      ? ([initial, undefined] as const)
      : createStore<RouteSnapshot>(structuredClone(initial));
  const dispose = render(
    () => (
      <>
        {tool !== "home" && (
          <PageHeading
            {...props}
            tool={tool}
            navigation={callbacks.navigation}
            onAddClass={tool === "klasy" ? callbacks.classes.add : undefined}
          />
        )}
        <RouteView state={props} callbacks={callbacks} />
      </>
    ),
    host,
  );
  return {
    tool,
    dispose,
    /** Publish changed records without replacing their controls. @param next Current workspace view. */
    update: setProps && ((next: RouteSnapshot) => setProps(reconcile(structuredClone(next)))),
  };
}
