import test from "node:test";
import assert from "node:assert/strict";
import type { GroupDirectoryEntry, ProfileRecord } from "../../../src/storage/index.ts";
import { ValidationError } from "../../../src/storage/index.ts";
import {
  filterDirectoryForTool,
  matchesParticipant,
  parseGroupName,
  parsePastedNames,
  parseParticipantName,
  updateDrawForRemovedProfiles,
} from "../../../src/features/participants/index.ts";

test("parses pasted multi-name text into trimmed names while keeping duplicates", () => {
  assert.deepEqual(parsePastedNames("  Ola \r\n\r\nOla\n  Kasia  "), ["Ola", "Ola", "Kasia"]);
  assert.deepEqual(parsePastedNames("  \n\t\n"), []);
  assert.equal(parseParticipantName("  Ola  "), "Ola");
  assert.equal(parseGroupName("  7B  "), "7B");
  assert.throws(() => parsePastedNames("Ola\n\u0007"), ValidationError);
  assert.throws(() => parseParticipantName("\u0007Ola"), ValidationError);
  assert.throws(() => parseGroupName(""), ValidationError);
});

test("filters directory metadata by tool scope and lifecycle without including other tools", () => {
  const entries: GroupDirectoryEntry[] = [
    { groupId: "class-a", scope: "class", tool: null, name: "7B", state: "active" },
    { groupId: "class-b", scope: "class", tool: null, name: "7C", state: "archived" },
    {
      groupId: "named-losik",
      scope: "named",
      tool: "losik",
      name: "Koło",
      state: "active",
    },
    {
      groupId: "named-sklady",
      scope: "named",
      tool: "sklady",
      name: "Koło",
      state: "active",
    },
    {
      groupId: "named-archived",
      scope: "named",
      tool: "losik",
      name: "Stara",
      state: "archived",
    },
    {
      groupId: "quick-losik",
      scope: "quick",
      tool: "losik",
      name: null,
      state: "active",
    },
    {
      groupId: "quick-sklady",
      scope: "quick",
      tool: "sklady",
      name: null,
      state: "active",
    },
  ];
  assert.deepEqual(filterDirectoryForTool(entries, "losik"), {
    classes: [entries[0]],
    named: [entries[2]],
    quick: entries[5],
    archived: [entries[1], entries[4]],
  });
  assert.deepEqual(filterDirectoryForTool(entries, "gramy"), {
    classes: [entries[0]],
    named: [],
    quick: null,
    archived: [entries[1]],
  });
  assert.deepEqual(filterDirectoryForTool([], "ocenomat"), {
    classes: [],
    named: [],
    quick: null,
    archived: [],
  });
});

test("matches participant search case-insensitively and treats blank query as all", () => {
  assert.equal(matchesParticipant({ displayName: "Ola" }, "  oL  "), true);
  assert.equal(matchesParticipant({ displayName: "Ola" }, "kasia"), false);
  assert.equal(matchesParticipant({ displayName: "Ola" }, "   "), true);
});

test("updates draw captures only for referenced removed profiles and preserves progress", () => {
  const winner = { displayName: "Ola", label: 1, guest: false } satisfies ProfileRecord;
  const queued = { displayName: "Kasia", label: 2, guest: false } satisfies ProfileRecord;
  const other = { displayName: "Ania", label: 3, guest: false } satisfies ProfileRecord;
  const draw = {
    status: "realized" as const,
    winnerId: "winner",
    queue: ["queued"],
    noRepeat: 4,
    captured: [{ participantId: "old", displayName: "Old", label: 9 }],
  };
  const unchanged = updateDrawForRemovedProfiles(draw, new Map([["other", other]]));
  assert.equal(unchanged, null);
  const updated = updateDrawForRemovedProfiles(
    draw,
    new Map([
      ["winner", winner],
      ["queued", queued],
    ]),
  );
  assert.deepEqual(updated, {
    status: "realized",
    winnerId: "winner",
    queue: ["queued"],
    noRepeat: 4,
    captured: [
      { participantId: "old", displayName: "Old", label: 9 },
      { participantId: "winner", displayName: "Ola", label: 1 },
      { participantId: "queued", displayName: "Kasia", label: 2 },
    ],
  });
  assert.equal(
    updateDrawForRemovedProfiles({ status: "empty" }, new Map([["winner", winner]])),
    null,
  );
});
