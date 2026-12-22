/** Visual names, descriptions, and paint roles for the dashboard. */
export const tools = {
  sklady: ["Składy", "Drużyny, grupy i pary", "sky"],
  gramy: ["Gramy", "Mecze i turnieje", "peach"],
  losik: ["Losik", "Losowanie osób i kolejki", "lilac"],
  cyk: ["Cyk", "Minutnik i interwały", "sage"],
  ocenomat: ["Paczkomat", "Zadania w skrytkach", "locker"],
  klasy: ["Moje klasy", "Listy uczniów", ""],
} as const;
export type Tool = keyof typeof tools;
/** Line drawings on the design kit's 24-unit symbol grid. */
const drawings = {
  classes:
    '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4Z"/><path d="M5 16h14M9 8h6m-6 4h4"/>',
  sklady:
    '<circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="7" r="2.5"/><path d="M2.5 18v-2a3.5 3.5 0 0 1 3.5-3.5h2a3.5 3.5 0 0 1 3.5 3.5v2m1 0v-2a3.5 3.5 0 0 1 3.5-3.5h2a3.5 3.5 0 0 1 3.5 3.5v2"/>',
  gramy:
    '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M3 9h3v6H3m18-6h-3v6h3"/><circle cx="12" cy="12" r="2.4"/>',
  losik:
    '<path d="m8 6 .5-2a1.8 1.8 0 0 1 2.2-1.3l9 2.4A1.8 1.8 0 0 1 21 7.3L19 15"/><rect x="4" y="7" width="14" height="14" rx="2"/><path d="M11 10.5v7m-3.5-3.5h7"/>',
  cyk: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9.5 2h5m5 4 1.5-1.5"/>',
  ocenomat:
    '<rect x="3" y="3" width="7" height="7" rx="1.15" fill="currentColor"/><rect x="14" y="3" width="7" height="7" rx="1.15"/><rect x="3" y="14" width="7" height="7" rx="1.15"/><rect x="14" y="14" width="7" height="7" rx="1.15"/>',
};
/** Draw an accessible-by-context app symbol identified by name. */
export function icon(name: keyof typeof drawings) {
  return (
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    drawings[name] +
    "</svg>"
  );
}
