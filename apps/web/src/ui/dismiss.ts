import { requireElement } from "./dom.ts";

// A fresh form after a save or reload owns a fresh baseline, even in the same dialog.
const edits = new WeakMap<HTMLFormElement, () => boolean>();
const choices = new WeakMap<HTMLElement, () => void>();

/** Track pending named fields, including repeated attendance IDs, or a tool's own draft. */
export function trackDraft(form: HTMLFormElement, changed?: () => boolean) {
  if (!changed) {
    const values = () => JSON.stringify([...new FormData(form)]);
    const initial = values();
    changed = () => values() !== initial;
  }
  edits.set(form, changed);
}

/** Ignore filters outside the active form and dialogs with no editable fields. */
export function hasDialogDraft(dialog: HTMLDialogElement) {
  const form = dialog.querySelector("form");
  return !!form && !!edits.get(form)?.();
}

/** Route the close button and Cancel through the same save guards as Escape. */
export function requestDismiss(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || dialog.inert) return;
  if (typeof dialog.requestClose === "function") dialog.requestClose();
  else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
}

/** Only an explicit discard can run the pending action, which may cancel just a rename. */
function showChoice(dialog: HTMLDialogElement, discard?: () => void) {
  const choice = requireElement(".discard-choice", dialog);
  if (discard) choices.set(choice, discard);
  else choices.delete(choice);
  choice.hidden = !discard;
  for (const part of dialog.querySelectorAll<HTMLElement>(
    ".dialog-heading, .dialog-body, .dialog-actions",
  ))
    part.inert = !!discard;
  requireElement(discard ? ".discard-choice button" : ".dialog-dismiss", dialog).focus();
}

/** Escape backs out of the discard choice rather than confirming it. */
export function guardDraft(dialog: HTMLDialogElement, discard = () => dialog.close()) {
  if (dialog.querySelector(".discard-choice:not([hidden])")) keepEditing(dialog);
  else if (hasDialogDraft(dialog)) showChoice(dialog, discard);
  else return false;
  return true;
}

/** Return to the draft without changing validation or conflict state. */
export function keepEditing(dialog: HTMLDialogElement | null) {
  if (dialog?.open && !dialog.inert) showChoice(dialog);
}

/** Apply the chosen dismissal once, after restoring the editor's controls. */
export function discardDraft(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || dialog.inert) return;
  const discard = choices.get(requireElement(".discard-choice", dialog));
  if (!discard) return;
  showChoice(dialog);
  discard();
}
