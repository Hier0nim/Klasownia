import { navigationLayout, type ToolNavigation } from "../app/navigation.ts";
import { Illustration } from "./art.tsx";
import { Button, BoardButton, Options, type OptionAction } from "./controls.tsx";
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

type ToolMenuProps = {
  tool: Tool;
  headingId?: string;
  navigation: ToolNavigation;
  board?: boolean;
  phoneActions?: OptionAction[];
};

/** Keep one overflow menu in each compact view, including the independent set editor. */
export function ToolMenu(props: ToolMenuProps) {
  const actions = (): OptionAction[] => {
    const navigation = props.navigation;
    const items: OptionAction[] = [];
    if (props.board && navigationLayout() === "phone") {
      items.push({ testId: "menu-board", label: "Na tablicę", onClick: navigation.startBoard });
    }
    if (props.phoneActions) items.push(...props.phoneActions);
    if (props.tool !== "klasy") {
      items.push({
        testId: "menu-classes",
        label: "Moje klasy",
        onClick: () => navigation.goTo("#/klasy"),
      });
    }
    items.push(
      { testId: "menu-theme", label: "Zmień motyw", onClick: navigation.toggleTheme },
      { testId: "menu-backup", label: "Kopia zapasowa", onClick: navigation.openBackup },
      { testId: "menu-home", label: "Wszystkie narzędzia", onClick: () => navigation.goTo("#/") },
    );
    return items;
  };
  return (
    <div class="phone-options" data-testid="tool-menu">
      <Options
        id={"tool-menu-" + (props.headingId ?? props.tool)}
        label="Opcje narzędzia"
        actions={navigationLayout() === "desktop" ? [] : actions()}
      />
    </div>
  );
}

/** Show the tool title and, when available, the lesson switcher and board action. */
export function PageHeading(
  props: ToolMenuProps & {
    onAddClass?: () => void;
    switchId?: string;
    library?: string;
    name?: string;
    onLibrary?: () => void;
  },
) {
  const [name, description] = tools[props.tool];
  return (
    <header class="page-head" data-testid={"page-heading-" + props.tool}>
      <a
        data-testid="tool-back"
        class="phone-back kl-focus"
        href="#/"
        aria-label="Wróć do narzędzi"
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
      </a>
      <span class="app-icon">
        <Illustration tool={props.tool} />
      </span>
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
            {props.name !== props.library && (
              <span class={props.name ? "sr-only" : ""}>{props.library}</span>
            )}
            {props.name && <strong data-testid="lesson-name">{props.name}</strong>}
          </Button>
        ) : (
          <p>{description}</p>
        )}
      </div>
      <div class="page-actions">
        {props.onAddClass && (
          <Button
            id="add-class"
            data-testid="class-add"
            variant="primary"
            aria-label="Dodaj klasę"
            onClick={props.onAddClass}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              stroke-width="1.65"
              stroke-linecap="round"
            >
              <path d="M5 12h14M12 5v14" />
            </svg>
            <span>
              Dodaj<span class="class-noun"> klasę</span>
            </span>
          </Button>
        )}
        {props.board && <BoardButton data-action="board" />}
        <ToolMenu {...props} />
      </div>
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
