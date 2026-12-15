import "./roulette.css";
import { recheckStorage } from "../../app/browser-storage.ts";
/** Play a short card reel after the winner has already been selected.
 * @param host Result container.
 * @param names Eligible names to display.
 * @param winner The committed draw result.
 */
export function animateDraw(host: HTMLElement | null, names: string[], winner?: string) {
  if (
    !host ||
    names.length < 2 ||
    !winner ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const reel = document.createElement("div");
  reel.className = "roulette-reel";
  reel.dataset.testid = "draw-reel";
  reel.setAttribute("aria-hidden", "true");
  const alternatives = names.filter((name) => name !== winner);
  if (!alternatives.length) return;
  for (const name of [
    ...Array.from({ length: 10 }, (_, index) => alternatives[index % alternatives.length]),
    winner,
  ]) {
    const card = document.createElement("span");
    card.textContent = name;
    reel.append(card);
  }
  reel.lastElementChild?.setAttribute("data-testid", "draw-final-card");
  host.setAttribute("aria-busy", "true");
  host.append(reel);
  reel
    .animate([{ transform: "translateY(0)" }, { transform: "translateY(-90.9091%)" }], {
      duration: 1650,
      easing: "cubic-bezier(.12,.72,.16,1)",
    })
    .finished.catch(() => {})
    .then(() => {
      reel.remove();
      host.removeAttribute("aria-busy");
      recheckStorage();
    });
}
