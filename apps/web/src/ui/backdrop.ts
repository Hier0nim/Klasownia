/** Dismiss only after the browser dispatches the click, so it cannot hit the page below. */
export function installBackdrop(dialog: HTMLDialogElement, dismiss: () => void) {
  let start: PointerEvent | undefined;
  let released = false;

  function outside(event: MouseEvent) {
    if (
      event.target !== dialog ||
      !dialog.open ||
      dialog.inert ||
      dialog.matches('[aria-busy="true"]') ||
      dialog.querySelector(":popover-open")
    )
      return false;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return (
      event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom
    );
  }

  function matches(event: MouseEvent) {
    // Older browsers deliver clicks as MouseEvents without a pointer ID.
    return (
      start &&
      (!(event instanceof PointerEvent) || event.pointerId === start.pointerId) &&
      Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) <= 8 &&
      outside(event)
    );
  }

  function reset() {
    start = undefined;
    released = false;
  }

  dialog.addEventListener("pointerdown", (event) => {
    reset();
    if (event.isPrimary && event.button === 0 && outside(event)) start = event;
  });
  dialog.addEventListener("pointermove", (event) => {
    if (start && !released && !matches(event)) reset();
  });
  dialog.addEventListener("pointercancel", reset);
  dialog.addEventListener("close", reset);
  dialog.addEventListener("pointerup", (event) => {
    if (!released && event.isPrimary && event.button === 0 && matches(event)) released = true;
    else reset();
  });
  dialog.addEventListener("click", (event) => {
    const accepted = released && event.button === 0 && matches(event);
    reset();
    if (!accepted) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
}
