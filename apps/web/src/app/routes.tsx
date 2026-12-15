import { Game, type GameCommands } from "../features/gramy/game.tsx";
import { Timer } from "../features/cyk/timer.tsx";
import type { createTimerCommands } from "../features/cyk/commands.ts";
import { render } from "@solidjs/web";
import { For, createStore, reconcile } from "solid-js";
import { PageHeading, ToolMark } from "../ui/patterns.tsx";
import { tools, type Tool } from "./tools.ts";
import { Classes, type ClassActions } from "../features/classes/views.tsx";
import type { SavedClass } from "./workspace-schema.ts";
import { Division } from "../features/teams/division.tsx";
import { Picker } from "../features/losik/picker.tsx";

/** Open any tool directly from the launcher. */
function Launcher() {
  const keys = Object.keys(tools) as Tool[];
  return (
    <>
      <h1 class="kl-title launcher-title" data-testid="launcher-heading">
        Narzędzia
      </h1>
      <nav class="tool-grid" aria-label="Narzędzia lekcyjne">
        <For each={keys}>
          {(key) => {
            const [name, description] = tools[key];
            return (
              <a class="tile kl-focus" data-testid={"launch-" + key} href={"#/" + key}>
                <ToolMark class="tool-mark" tool={key} />
                <span class="tile-body">
                  <strong>{name}</strong>
                  <small>{description}</small>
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
    | ({ tool: "sklady" } & Parameters<typeof Division>[0])
    | ({ tool: "gramy" } & Omit<Parameters<typeof Game>[0], "commands" | "now">)
    | ({ tool: "cyk" } & Omit<Parameters<typeof Timer>[0], "commands" | "now">)
  );
export type RouteSnapshot = { tool: "home" } | { tool: "klasy" } | ActivitySnapshot;

type RouteCallbacks = {
  now: () => number;
  classes: ClassActions;
  classList: () => SavedClass[];
  game: GameCommands;
  timer: ReturnType<typeof createTimerCommands>;
  setPickerMode: Parameters<typeof Picker>[0]["setMode"];
};

/** Mount the view for a fixed tool. @param props Current snapshot and callbacks. */
function RouteView(props: { state: RouteSnapshot; callbacks: RouteCallbacks }) {
  const state = props.state;
  const { now, game, timer } = props.callbacks;
  switch (state.tool) {
    case "home":
      return <Launcher />;
    case "klasy":
      return <Classes classes={props.callbacks.classList()} actions={props.callbacks.classes} />;
    case "losik":
      return <Picker {...state} setMode={props.callbacks.setPickerMode} />;
    case "sklady":
      return <Division {...state} />;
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
    initial.tool === "home" || initial.tool === "klasy"
      ? ([initial, undefined] as const)
      : createStore<RouteSnapshot>(structuredClone(initial));
  const dispose = render(
    () => (
      <>
        {tool !== "home" && <PageHeading {...props} tool={tool} />}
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
