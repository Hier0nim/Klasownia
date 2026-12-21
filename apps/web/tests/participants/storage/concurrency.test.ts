import assert from "node:assert/strict";
import test from "node:test";
import {
  archiveGroup,
  commitPreview,
  createRosterDraft,
  previewDeleteGroup,
  promoteGroup,
  removeGuest,
  renameParticipant,
} from "../../../src/features/participants/index.ts";
import { seedGroup, setDraw } from "../../support/storage/participants.ts";
import {
  drawValue,
  emptyDraw,
  groupInitChanges,
  membershipRef,
  orderRef,
  profileRef,
  profileValue,
  scopeValue,
  uuid,
  scopeRef,
  lifecycleRef,
  sessionRef,
} from "../../support/records.ts";
import { createTestContext } from "../../support/storage/store.ts";

const groupId = uuid(1);
const member = uuid(2);
const guest = uuid(3);
const members = [{ id: member, displayName: "Ola", label: 1 }];

test("archiving a list invalidates a pending promotion", async (t) => {
  const { open, storage } = createTestContext(t);
  const { store } = await open();
  await seedGroup(store, { groupId, members, scope: scopeValue("named") });
  const list = await store.readGroup(groupId);
  await archiveGroup(store, list);
  await assert.rejects(promoteGroup(store, list, "7A"), storage.GuardConflictError);
  assert.deepEqual((await store.readGroup(groupId)).scope, list.scope);
});

test("drawing someone invalidates pending removals even after clearing the draw", async (t) => {
  const { open, storage } = createTestContext(t);
  const { store } = await open();
  await seedGroup(store, {
    groupId,
    members,
    guests: [{ id: guest, displayName: "Jan", label: 2 }],
  });
  const before = await store.readGroup(groupId);
  const draft = createRosterDraft(store, before);
  draft.removeParticipant(member);
  const deletion = await previewDeleteGroup(store, groupId);
  await setDraw(store, groupId, drawValue(guest, [member]));
  await assert.rejects(removeGuest(store, before, guest), storage.GuardConflictError);
  await assert.rejects(draft.save(), storage.GuardConflictError);
  await setDraw(store, groupId, emptyDraw());
  await assert.rejects(commitPreview(store, deletion), storage.GuardConflictError);
  const after = await store.readGroup(groupId);
  assert.notEqual(after.draw.version, before.draw.version);
  assert.deepEqual(after.profiles, before.profiles);
});

test("deletion reserves the group's IDs even after the store reopens", async (t) => {
  const { open, storage } = createTestContext(t);
  const admin = await open();
  const { store } = admin;
  await seedGroup(store, { groupId, members });
  await commitPreview(store, await previewDeleteGroup(store, groupId));
  admin.close();
  const { store: next } = await open();
  const changes = groupInitChanges(groupId, member, "Ola");
  const { records } = await next.observe(changes.map((c) => c.target));
  assert.ok(records.every((row) => row.status === "deleted"));
  await assert.rejects(
    next.transact({ fence: next.fence, guards: [], changes }),
    storage.GuardConflictError,
  );
});

test("adding a namesake tolerates a sibling rename but checks stored labels", async (t) => {
  const { open } = createTestContext(t);
  const { store } = await open();
  await seedGroup(store, { groupId, members });
  const before = await store.readGroup(groupId);
  const draft = createRosterDraft(store, before, { newId: () => uuid(4) });
  draft.addName("Ola");
  await renameParticipant(store, before, member, "Aleksandra");
  await draft.save();
  const group = await store.readGroup(groupId);
  assert.equal(group.profiles.get(member)?.value.displayName, "Aleksandra");
  assert.equal(group.profiles.get(uuid(4))?.value.label, 2);
  const participantIds = [...group.order.value.participantIds, uuid(5)];
  const { guards } = await store.observe([
    scopeRef(groupId),
    lifecycleRef(groupId),
    sessionRef(groupId),
  ]);
  await assert.rejects(
    store.transact({
      fence: store.fence,
      guards,
      changes: [
        {
          op: "put",
          target: membershipRef(groupId),
          expected: group.membership.version,
          value: { participantIds },
        },
        {
          op: "put",
          target: orderRef(groupId),
          expected: group.order.version,
          value: { participantIds },
        },
        {
          op: "put",
          target: profileRef(groupId, uuid(5)),
          expected: "absent",
          value: profileValue("Ola", false, 2),
        },
      ],
    }),
    /unique within the group/,
  );
  assert.deepEqual(await store.readGroup(groupId), group);
});
