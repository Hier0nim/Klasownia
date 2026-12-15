import { Button, BoardButton } from "./controls.tsx";
import { tools, icon, type Tool } from "../app/tools.ts";
import type { JSX } from "@solidjs/web";

/** Display a tool icon with its theme colour. */
export function ToolMark(props: { tool: Tool; class: string }) {
  const color = tools[props.tool][2];
  return (
    <span
      class={props.class + (color ? " kl-activity" : "")}
      style={{ "--kl-activity-color": color && "var(--kl-paint-" + color + ")" }}
      innerHTML={icon(props.tool === "klasy" ? "classes" : props.tool)}
    />
  );
}

/** Show the tool title and, when available, the lesson switcher and board action. */
export function PageHeading(props: {
  tool: Tool;
  headingId?: string;
  switchId?: string;
  library?: string;
  name?: string;
  board?: boolean;
  onLibrary?: () => void;
}) {
  const [name, description] = tools[props.tool];
  return (
    <header class="page-head" data-testid={"page-heading-" + props.tool}>
      <ToolMark class="app-icon" tool={props.tool} />
      <div class="page-context">
        <h1
          class="kl-title"
          id={props.headingId}
          data-testid="tool-title"
          tabindex={props.headingId ? "-1" : undefined}
        >
          {name}
        </h1>
        {props.library ? (
          <Button
            class="lesson-switch"
            data-testid={"lesson-switch-" + props.tool}
            id={props.switchId}
            onClick={props.onLibrary}
            data-action={props.onLibrary ? undefined : "show-activities"}
            data-tool={props.tool}
            aria-haspopup="dialog"
          >
            <span>{props.library}</span>
            {props.name && <strong data-testid="lesson-name">{props.name}</strong>}
          </Button>
        ) : (
          <p>{description}</p>
        )}
      </div>
      {props.board && (
        <div class="page-actions">
          <BoardButton data-action="board" />
        </div>
      )}
    </header>
  );
}

/** Group settings or rows under a heading that can hold an action. */
export function Panel(props: { title: string; action?: JSX.Element; children: JSX.Element }) {
  return (
    <section class="panel">
      <div class="section-head library-heading">
        <h2>{props.title}</h2>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

/** Pair a label with the supplied control. Its ID must match `props.id`. */
export function Field(props: { id: string; label: string; children: JSX.Element }) {
  return (
    <div>
      <label class="kl-label" for={props.id}>
        {props.label}
      </label>
      {props.children}
    </div>
  );
}
