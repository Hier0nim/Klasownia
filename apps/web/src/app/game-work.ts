import { id, initialGame } from "./storage.ts";
import type { Workspace } from "./workspace-schema.ts";
import type { GameRecord } from "../storage/types.ts";

/** The selected game belongs to this tab. The records contain only teaching data. */
export function activeGame(state: Workspace): GameRecord {
  const active = state.activities?.gramy?.active ?? { id: "initial", name: "" };
  const roster = state.sources.gramy;
  return { header: active, data: state.game, ...(roster && { roster }) };
}

export function encodeGames(state: Workspace): GameRecord[] {
  const index = state.activities?.gramy;
  return [
    activeGame(state),
    ...(index?.saved ?? []).map(({ id, name, ...item }) => ({ header: { id, name }, ...item })),
  ];
}

/** Take ownership of a detached read. Archived games never become the active draft. */
export function decodeGames(
  state: Workspace,
  records: readonly GameRecord[],
  activeId?: string,
  unchanged?: ReadonlySet<string>,
) {
  // An editor keeps the active object as its version guard across unrelated updates.
  const current = state.activities?.gramy;
  const available = records.filter((record) => !record.archived);
  const active =
    available.find((record) => record.header.id === activeId) ??
    available.find((record) => record.data.stage === "live") ??
    available[0];
  const saved = records
    .filter((record) => record !== active)
    .map(({ header, ...item }) => ({ ...header, ...item }));
  if (current && current.active.id === active?.header.id && unchanged?.has(current.active.id)) {
    current.saved = saved;
    return;
  }
  (state.activities ??= {}).gramy = { active: active?.header ?? { id: id(), name: "" }, saved };
  state.game = active?.data ?? initialGame();
  if (active?.roster) state.sources.gramy = active.roster;
  else delete state.sources.gramy;
}
