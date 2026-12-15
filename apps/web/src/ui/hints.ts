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
  let navigating = false;
  let hovered: HTMLElement | null = null;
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

  /** A replacement control can receive pointerover without the mouse moving. */
  function enter(event: PointerEvent | FocusEvent) {
    if (event instanceof PointerEvent && (event.pointerType !== "mouse" || event.buttons)) return;
    if (event.target instanceof Node && hint.contains(event.target)) {
      clearTimeout(leaveDelay);
      return;
    }
    const target = event.target instanceof Element ? event.target.closest("[data-hint]") : null;
    if (!(target instanceof HTMLElement)) return;
    if (event instanceof PointerEvent) {
      // Escape dismisses the hint until the mouse leaves this control.
      if (hovered === target) return;
      hovered = target;
    } else if (!navigating || !target.matches(":focus-visible")) return;
    if (target === owner || target === pending) {
      clearTimeout(leaveDelay);
      return;
    }
    hide();
    pending = target;
    delay = setTimeout(() => show(target), event.type === "focusin" ? 400 : 650);
  }

  /** Allow the pointer to cross the gap between a control and its hint. */
  function leave(event: PointerEvent | FocusEvent) {
    const target = event.target;
    const next = event.relatedTarget;
    if (event.type === "pointerout" && !(next instanceof Node && hovered?.contains(next)))
      hovered = null;
    const control = owner ?? pending;
    if (
      !(target instanceof Node) ||
      !control ||
      (!control.contains(target) && !hint.contains(target))
    )
      return;
    if (event.type === "pointerout") {
      if (next instanceof Node && (control.contains(next) || hint.contains(next))) return;
      if (navigating && control.contains(root.activeElement)) return;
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

  root.addEventListener("pointermove", enter);
  root.addEventListener("focusin", enter);
  root.addEventListener("pointerout", leave);
  root.addEventListener("focusout", leave);
  root.addEventListener(
    "pointerdown",
    () => {
      navigating = false;
      hide();
    },
    true,
  );
  for (const type of ["click", "scroll", "close"]) root.addEventListener(type, hide, true);
  root.defaultView?.addEventListener("resize", hide);
  root.defaultView?.addEventListener("hashchange", hide);
  root.addEventListener(
    "keydown",
    (event) => {
      if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      // Activation can restore visible focus without requesting another hint.
      navigating = /^(Tab|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End)$/.test(event.key);
      if (navigating) return;
      if (event.key === "Escape" && owner) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      hide();
    },
    true,
  );
}
