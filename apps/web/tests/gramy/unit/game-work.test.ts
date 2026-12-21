import assert from "node:assert/strict";
import test from "node:test";
import { decodeGames, encodeGames } from "../../../src/app/game-work.ts";
import { initialGame, initialWorkspace } from "../../../src/app/storage.ts";

test("an editor retains its game only while the same version is displayed", () => {
  const state = initialWorkspace(false);
  const game = { header: { id: "cup", name: "Puchar" }, data: initialGame() };
  decodeGames(state, [game]);
  const edited = state.game;
  decodeGames(state, [structuredClone(game)], "cup", new Set(["cup"]));
  assert.equal(state.game, edited);
  decodeGames(state, [structuredClone(game)], "cup", new Set());
  assert.notEqual(state.game, edited);
});

test("the selected game is tab-local and archived games never open as drafts", () => {
  const state = initialWorkspace(false);
  const draft = { header: { id: "draft", name: "Szkic" }, data: initialGame() };
  const live = {
    header: { id: "cup", name: "Puchar" },
    data: { ...initialGame(), stage: "live" as const },
  };
  const archived = { header: { id: "old", name: "Finał" }, data: initialGame(), archived: true };
  const records = [draft, live, archived];
  decodeGames(state, records, "draft");
  assert.deepEqual(encodeGames(state), records);
  decodeGames(state, records, "old");
  assert.equal(state.game.stage, "live");
  decodeGames(state, [archived]);
  assert.equal(state.game.stage, "setup");
  assert.notEqual(state.activities?.gramy?.active.id, "old");
  assert.equal(state.activities?.gramy?.saved[0].archived, true);
});
