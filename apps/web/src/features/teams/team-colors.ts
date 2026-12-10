/** Shared team colors used by Składy and Gramy. The index survives import and renaming. */
const paints = ["sky", "peach", "lilac", "sage", "locker", "rose", "mint", "blue"];

/** Return the CSS paint token for a team's stable color index.
 * @param color Team colour index.
 */
export function teamPaint(color: number) {
  if (!Number.isInteger(color) || color < 0) color = 0;
  if (color < paints.length) return "var(--kl-paint-" + paints[color] + ")";
  const hue = (color * 137.508) % 360;
  return "hsl(" + hue.toFixed(2) + " 55% " + (color % 2 ? 72 : 80) + "%)";
}
