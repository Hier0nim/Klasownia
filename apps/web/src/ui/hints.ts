/** Show supplemental action hints on keyboard focus or mouse hover.
 * @param root Application document.
 */
export function installHints(root: Document) {
  const hint = root.createElement("div");
  hint.className = "action-hint";
  hint.id = "action-hint";
  hint.dataset.testid = "action-hint";
  hint.setAttribute("popover", "manual");
  hint.setAttribute("role", "tooltip");
  root.body.append(hint);
  let owner: HTMLElement | null = null;
  let pending: HTMLElement | null = null;
  let delay: ReturnType<typeof setTimeout> | undefined;
  let leaveDelay: ReturnType<typeof setTimeout> | undefined;

  /** Release the hint and preserve any field descriptions. */
  function hide() {
    clearTimeout(delay);
    clearTimeout(leaveDelay);
    pending = null;
    if (hint.matches(":popover-open")) hint.hidePopover();
    if (owner) {
      const remaining = (owner.getAttribute("aria-describedby") || "")
        .split(" ")
        .filter((id) => id && id !== hint.id);
      if (remaining.length) owner.setAttribute("aria-describedby", remaining.join(" "));
      else owner.removeAttribute("aria-describedby");
    }
    owner = null;
  }

  /** Position the hint without letting it overflow the viewport. */
  function show(target: HTMLElement) {
    pending = null;
    if (!target.dataset.hint || !target.getClientRects().length || target.matches(":disabled"))
      return;
    owner = target;
    hint.textContent = target.dataset.hint ?? "";
    target.setAttribute(
      "aria-describedby",
      [target.getAttribute("aria-describedby"), hint.id].filter(Boolean).join(" "),
    );
    hint.showPopover();
    const box = target.getBoundingClientRect();
    hint.style.left = Math.max(8, Math.min(box.left, innerWidth - hint.offsetWidth - 8)) + "px";
    hint.style.top =
      (box.top > hint.offsetHeight + 12 ? box.top - hint.offsetHeight - 6 : box.bottom + 6) + "px";
  }

  function enter(event: PointerEvent | FocusEvent) {
    if (event instanceof PointerEvent && event.pointerType === "touch") return;
    if (event.target instanceof Node && hint.contains(event.target)) {
      clearTimeout(leaveDelay);
      return;
    }
    const target = event.target instanceof Element ? event.target.closest("[data-hint]") : null;
    if (!(target instanceof HTMLElement)) return;
    // A tap can focus a button after pointerover. Only keyboard focus should arm a hint.
    if (event instanceof FocusEvent && !target.matches(":focus-visible")) return;
    if (target === owner || target === pending) {
      clearTimeout(leaveDelay);
      return;
    }
    hide();
    pending = target;
    delay = setTimeout(() => show(target), event.type === "focusin" ? 150 : 450);
  }

  /** Allow the pointer to cross the gap between a control and its hint. */
  function leave(event: PointerEvent | FocusEvent) {
    const target = event.target;
    const next = event.relatedTarget;
    const control = owner ?? pending;
    if (
      !(target instanceof Node) ||
      !control ||
      (!control.contains(target) && !hint.contains(target))
    )
      return;
    if (event.type === "pointerout") {
      if (next instanceof Node && (control.contains(next) || hint.contains(next))) return;
      if (control.contains(root.activeElement)) return;
      if (!owner) hide();
      else leaveDelay = setTimeout(hide, 180);
    } else if (
      !(next instanceof Node && control.contains(next)) &&
      !control.matches(":hover") &&
      !hint.matches(":hover")
    ) {
      hide();
    }
  }

  root.addEventListener("pointerover", enter);
  root.addEventListener("focusin", enter);
  root.addEventListener("pointerout", leave);
  root.addEventListener("focusout", leave);
  for (const type of ["pointerdown", "scroll", "close"]) root.addEventListener(type, hide, true);
  root.defaultView?.addEventListener("hashchange", hide);
  root.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      if (owner) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      hide();
    },
    true,
  );
}
