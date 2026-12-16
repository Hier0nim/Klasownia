import { omit } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { Workspace } from "../app/workspace-schema.ts";
import { discardDraft, keepEditing, requestDismiss } from "./dismiss.ts";

/** Return the action that replaces the draft once the dialog is interactive again. */
export type DialogProblem = { message: string; reload: () => Promise<false | (() => void)> };
/** Apply form data to a disposable workspace proposal, or return a validation message. */
export type DialogAction = (
  data: FormData,
  draft: Workspace,
) => string | null | Promise<string | DialogProblem>;
export type OpenDialog = (
  title: string,
  content: () => JSX.Element,
  submit?: string,
  action?: DialogAction,
) => void;
/** Confirm a workspace change. Reset its source form after saving or loading a newer save. */
export type ConfirmAction = (
  title: string,
  message: string,
  label: string,
  apply: (draft: Workspace) => void,
  resetForm?: () => void,
) => void;

type ButtonProps = JSX.IntrinsicElements["button"] & {
  variant?: "primary" | "text" | "icon" | "danger";
  "data-testid"?: string;
  "data-hint"?: string;
  "data-action"?: string;
};

/** Use native button attributes. `title` supplies the shared pointer and keyboard hint. */
export function Button(props: ButtonProps) {
  return (
    <button
      type={props.type || "button"}
      class={["kl-button", props.variant && "kl-button--" + props.variant, props.class]}
      {...omit(props, "type", "variant", "class", "children", "title")}
      data-hint={props.title || props["data-hint"]}
    >
      {props.children}
    </button>
  );
}

/** Step an editable integer through the same input event as typing. */
export function Stepper(props: {
  id: string;
  testId?: string;
  label: string;
  min: number;
  max: number;
  value: number;
  change?: string;
  update?: (field: HTMLInputElement) => void;
}) {
  let field!: HTMLInputElement;
  function adjust(direction: 1 | -1) {
    const value = Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : props.value;
    field.valueAsNumber = Math.min(props.max, Math.max(props.min, Math.round(value) + direction));
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return (
    <div class="step-row">
      <label class="kl-label" for={props.id}>
        {props.label}
      </label>
      <div class="stepper" data-testid={(props.testId ?? props.id) + "-stepper"}>
        <Button
          variant="text"
          data-testid="step-decrease"
          aria-label={"Zmniejsz: " + props.label}
          onClick={() => adjust(-1)}
        >
          −
        </Button>
        <input
          ref={field}
          class="kl-field"
          type="number"
          inputmode="numeric"
          id={props.id}
          name={props.id}
          required
          min={props.min}
          max={props.max}
          value={props.value}
          data-testid={props.testId ?? props.id}
          data-change={props.change}
          onInput={(event) => props.update?.(event.currentTarget)}
        />
        <Button
          variant="text"
          data-testid="step-increase"
          aria-label={"Zwiększ: " + props.label}
          onClick={() => adjust(1)}
        >
          +
        </Button>
      </div>
    </div>
  );
}

function BoardIcon(props: { exit?: boolean }) {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.exit ? (
        <path d="m6 6 12 12M18 6 6 18" />
      ) : (
        <>
          <rect x="3" y="4" width="18" height="13" rx="2" />
          <path d="M8 21h8m-4-4v4" />
        </>
      )}
    </svg>
  );
}

/** Enter or leave board view. @param props Exit flag, CSS class and action. */
export function BoardButton(
  props: Pick<ButtonProps, "class" | "data-action"> & { exit?: boolean },
) {
  return (
    <Button
      variant="text"
      class={["board-control", props.class]}
      data-testid={props.exit ? "board-exit" : "board-enter"}
      data-action={props["data-action"]}
      title={props.exit ? "Wróć do widoku nauczyciela" : "Pokaż na pełnym ekranie"}
    >
      <BoardIcon exit={props.exit} />
      {props.exit ? "Wróć z tablicy" : "Na tablicę"}
    </Button>
  );
}

/** Use native radio controls so arrow keys change the selected option. */
export function Segmented<T extends string>(props: {
  name: string;
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset class="segments-field">
      <legend>{props.label}</legend>
      <div class="segments">
        {props.options.map((option) => (
          <label>
            <input
              id={props.name + "-" + option.value}
              data-testid={props.name + "-" + option.value}
              type="radio"
              name={props.name}
              value={option.value}
              checked={props.value === option.value}
              onChange={() => props.onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Keep actions outside the scrolling body. The caller opens the dialog and restores focus. */
export function DialogFrame(props: {
  id: string;
  title: string;
  dismissible?: boolean;
  children?: JSX.Element;
  actions?: JSX.Element;
}) {
  const heading = (
    <h2 id={props.id} data-testid="dialog-heading" tabindex="-1">
      {props.title}
    </h2>
  );
  return (
    <>
      {props.dismissible && (
        <div class="dialog-heading">
          {heading}
          <button
            class="dialog-dismiss kl-focus"
            type="button"
            aria-label="Zamknij okno"
            data-testid="dialog-dismiss"
            onClick={(event) => requestDismiss(event.currentTarget.closest("dialog"))}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M6 18 18 6" />
            </svg>
          </button>
        </div>
      )}
      <div class="dialog-body" data-testid={props.dismissible ? "dialog-body" : undefined}>
        {!props.dismissible && heading}
        {props.children}
      </div>
      {props.actions && (
        <div class="dialog-actions" data-testid="dialog-actions">
          {props.actions}
        </div>
      )}
      {props.dismissible && (
        <div
          class="discard-choice"
          data-testid="dialog-discard-choice"
          hidden
          role="group"
          aria-label="Odrzucić zmiany?"
        >
          <strong>Odrzucić zmiany?</strong>
          <Button
            type="button"
            data-testid="dialog-keep"
            onClick={(event) => keepEditing(event.currentTarget.closest("dialog"))}
          >
            Wróć do edycji
          </Button>
          <Button
            type="button"
            variant="danger"
            data-testid="dialog-discard"
            onClick={(event) => discardDraft(event.currentTarget.closest("dialog"))}
          >
            Odrzuć zmiany
          </Button>
        </div>
      )}
    </>
  );
}

/** Keep form feedback beside its actions with a stable live region. */
export function FormMessage(props: { id: string; message: string }) {
  return (
    <p
      id={props.id}
      class="kl-form-message kl-error"
      data-testid="form-message"
      role="status"
      hidden={!props.message}
    >
      {props.message}
    </p>
  );
}

export interface OptionAction {
  testId?: string;
  id?: string;
  label: string;
  onClick: (trigger: HTMLButtonElement) => void;
}

/** Use a native popover and return focus to its trigger before applying an action. */
export function Options(props: { id: string; label: string; actions: OptionAction[] }) {
  let panel!: HTMLDivElement;
  let trigger!: HTMLButtonElement;

  /** Focus the first action once the popover is visible. */
  function opened(event: Event) {
    if (
      !(event instanceof ToggleEvent) ||
      event.newState !== "open" ||
      !panel.matches(":popover-open")
    )
      return;
    panel.querySelector("button")?.focus({ preventScroll: true });
  }

  function moveFocus(event: KeyboardEvent) {
    const buttons = Array.from(panel.querySelectorAll("button"));
    const at = buttons.findIndex((button) => button === document.activeElement);
    const positions: Record<string, number> = {
      ArrowDown: (at + 1) % buttons.length,
      ArrowUp: (at + buttons.length - 1) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    buttons[positions[event.key]]?.focus();
  }

  return (
    <span class="options" data-testid="options-menu">
      <button
        ref={trigger}
        type="button"
        class="kl-button kl-button--icon options-trigger"
        data-testid="options-trigger"
        id={props.id + "-trigger"}
        aria-label={props.label}
        data-hint={props.label}
        popovertarget={props.id}
      >
        <svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="19" cy="12" r="1.7" />
        </svg>
      </button>
      <div
        ref={(element) => {
          panel = element;
          element.addEventListener("toggle", opened);
        }}
        id={props.id}
        class="options-panel"
        data-testid="options-panel"
        popover="auto"
        onKeyDown={moveFocus}
      >
        {props.actions.map((action) => (
          <button
            type="button"
            class="options-item kl-focus"
            id={action.id}
            data-testid={action.testId}
            onClick={() => {
              if (panel.matches(":popover-open")) panel.hidePopover();
              trigger.focus({ preventScroll: true });
              action.onClick(trigger);
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </span>
  );
}
