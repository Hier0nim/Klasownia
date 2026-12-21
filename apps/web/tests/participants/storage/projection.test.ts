import assert from "node:assert/strict";
import test from "node:test";
import { projectSession, sessionRoster } from "../../../src/app/participant-store.ts";
import { initialWorkspace } from "../../../src/app/storage.ts";
import {
  archiveGroup,
  createClassGroup,
  createRosterDraft,
  setAbsent,
} from "../../../src/features/participants/index.ts";
import { createTestContext } from "../../support/storage/store.ts";

test("pending roster refresh keeps team positions without making removed pupils eligible", async (t) => {
  const { store } = await createTestContext(t).open();
  const { groupId } = await createClassGroup(store, "7B", ["Ala", "Ada", "Ewa"]);
  const read = () => store.readGroup(groupId);
  const state = initialWorkspace(false);
  const roster = sessionRoster(await read());
  const [ala, ada, ewa] = roster.students;
  state.sources.sklady = roster;
  state.groups.teams = [
    { name: "A", members: [ala!, ada!] },
    { name: "B", members: [ewa!] },
  ];
  const draft = createRosterDraft(store, await read());
  draft.removeParticipant(ala!.id);
  await draft.save();
  projectSession(state, "sklady", await read());
  assert.deepEqual(state.sources.sklady.excluded, [ala!.id]);
  assert.deepEqual(state.groups.teams[0]!.members, [ala, ada]);
  await setAbsent(store, await read(), [ada!.id], true);
  projectSession(state, "sklady", await read());
  assert.deepEqual(state.groups.teams[0]!.members, [ala]);
  projectSession(state, "sklady", await read(), true);
  assert.deepEqual(state.groups.teams[0]!.members, []);
  assert.deepEqual(state.sources.sklady.excluded, [ada!.id]);

  await archiveGroup(store, await read());
  state.sources.sklady.excluded = [];
  projectSession(state, "sklady", await read());
  assert.deepEqual(state.sources.sklady.excluded, []);
});
