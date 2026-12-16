import { createSignal, flush, onCleanup } from "solid-js";
import { requireId } from "../ui/dom.ts";

/** Shell actions shared by the routed tools and Ocenomat's independent views. */
export interface ToolNavigation {
  goTo: (hash: "#/" | "#/klasy") => void;
  startBoard: (trigger: HTMLElement) => void;
  openBackup: (trigger: HTMLElement) => void;
  toggleTheme: () => void;
}

const narrow = matchMedia("(max-width: 699px)");
const short = matchMedia("(max-height: 500px) and (orientation: landscape)");
const layout = () => (narrow.matches ? "phone" : short.matches ? "landscape" : "desktop");
const [navigationLayout, setNavigationLayout] = createSignal(layout());
export { navigationLayout };

const equivalents = {
  home: ".top .home-link, .phone-back",
  board: ".page-actions .board-control",
  backup: ".backup-link",
  theme: ".top .theme-toggle",
  set: "#lesson-menu-trigger",
};

/** Return to the visible equivalent when a resize has hidden the original opener. */
export function focusNavigation(
  opener: HTMLElement | null,
  kind: keyof typeof equivalents = "home",
) {
  const visible = (el: HTMLElement) => el.getClientRects().length && !el.matches(":disabled");
  const find = (selector: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(selector)).find(visible);
  const target =
    opener && visible(opener)
      ? opener
      : (find(equivalents[kind]) ?? find(".phone-options .options-trigger"));
  (target ?? requireId("main")).focus({ preventScroll: true });
}

/** Change only the navigation controls, leaving tool forms and their drafts mounted. */
export function watchNavigationLayout() {
  // Chromium can blur a disappearing trigger before notifying media query listeners.
  let displaced: HTMLElement | null = null;
  function remember(event: FocusEvent) {
    const from = event.target;
    if (
      !event.relatedTarget &&
      from instanceof HTMLElement &&
      layout() !== navigationLayout() &&
      !from.getClientRects().length
    )
      displaced = from;
  }
  function update() {
    if (navigationLayout() === layout()) return;
    const active = document.activeElement === document.body ? displaced : document.activeElement;
    displaced = null;
    const menu = active?.closest(".phone-options, .lesson-tools .options");
    const panel = document.querySelector<HTMLElement>(
      ".phone-options :popover-open, .lesson-tools .options-panel:popover-open",
    );
    panel?.hidePopover();
    setNavigationLayout(layout());
    flush();
    if (document.querySelector("dialog[open]") || document.body.classList.contains("board")) return;
    if (menu || (panel && !active)) {
      const trigger = menu?.querySelector<HTMLElement>(".options-trigger");
      focusNavigation(trigger ?? null, menu?.closest(".lesson-view") ? "set" : "home");
    } else if (active instanceof HTMLElement && !active.getClientRects().length) {
      if (active.matches(".phone-back, .home-link")) focusNavigation(null);
      else if (active.matches(".board-control")) focusNavigation(null, "board");
      else if (active.closest(".top")) focusNavigation(null, "theme");
      else if (active.closest(".app-footer")) focusNavigation(null, "backup");
    }
  }
  const app = requireId("app");
  app.addEventListener("focusout", remember);
  onCleanup(() => app.removeEventListener("focusout", remember));
  for (const query of [narrow, short]) {
    query.addEventListener("change", update);
    onCleanup(() => query.removeEventListener("change", update));
  }
}
