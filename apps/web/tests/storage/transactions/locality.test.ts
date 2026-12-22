import test from "node:test";
import assert from "node:assert/strict";
import type { ProfileRecord, RecordChange } from "../../../src/storage/index.ts";
import { timerRef } from "../../../src/storage/index.ts";
import { bytesToText, commitToken, createTestContext } from "../../support/storage/store.ts";
import { drawValue as draw } from "../../support/records.ts";
import {
  drawRef,
  groupDrawGuards,
  groupInitChanges,
  groupProfileGuards,
  membershipValue,
  orderValue,
  profileRef,
  profileValue,
  scopeRef,
  uuid,
} from "../../support/records.ts";
import { installIdbSpy } from "../../support/storage/indexed-db.ts";

const groupA = uuid(401);
const groupB = uuid(402);
const participantA1 = uuid(403);
const participantA2 = uuid(404);
const participantB1 = uuid(405);
const workspaceA = uuid(413);
const generationA = uuid(414);

function pupil(displayName: string, label = 1): ProfileRecord {
  return profileValue(displayName, false, label);
}

function stores(calls: readonly { store: string }[]): string[] {
  return [...new Set(calls.map((call) => call.store))].sort();
}

function assertNoFullScans(
  calls: readonly {
    readonly store: string;
    readonly index: string | null;
    readonly method: string;
    readonly range: { readonly lower: unknown; readonly upper: unknown } | undefined;
  }[],
): void {
  for (const call of calls) {
    if (!["getAll", "getAllKeys", "clear", "openCursor", "openKeyCursor"].includes(call.method)) {
      continue;
    }
    const allowedProfileRange =
      call.store === "profiles" &&
      call.index === "groupId" &&
      call.method === "getAll" &&
      call.range !== undefined &&
      call.range.lower !== undefined &&
      call.range.upper !== undefined;
    assert.equal(
      allowedProfileRange,
      true,
      `unexpected full scan method ${call.method} on ${call.store}`,
    );
  }
}

test("writes one profile without touching unrelated tables or full-table scans", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const admin = await ctx.open();
    const store = admin.store;
    spy.clear();

    const created = await store.transact({
      fence: store.fence,
      guards: [],
      changes: [
        ...groupInitChanges(groupA, participantA1, "Ola 1").map((change) =>
          change.target.kind === "membership"
            ? {
                op: "put" as const,
                target: change.target,
                expected: "absent" as const,
                value: membershipValue([participantA1, participantA2]),
              }
            : change.target.kind === "order"
              ? {
                  op: "put" as const,
                  target: change.target,
                  expected: "absent" as const,
                  value: orderValue([participantA1, participantA2]),
                }
              : change,
        ),
        {
          op: "put",
          target: profileRef(groupA, participantA2),
          expected: "absent",
          value: pupil("Ola 2", 2),
        },
      ],
    });

    assert.deepEqual(stores(spy.calls), [
      "batches",
      "divisions",
      "draws",
      "lifecycles",
      "memberships",
      "meta",
      "names",
      "orders",
      "profiles",
      "scopes",
      "sessions",
      "tombstones",
    ]);
    assertNoFullScans(spy.calls);
    const pupilGets = spy.calls.filter(
      (call) => call.store === "profiles" && call.method === "get",
    );
    assert.deepEqual(
      pupilGets.map((call) => call.key),
      [
        [groupA, participantA1],
        [groupA, participantA2],
      ],
    );
    const pupilPuts = spy.calls.filter(
      (call) => call.store === "profiles" && call.method === "put",
    );
    assert.equal(pupilPuts.length, 2);
    const metaCalls = spy.calls.filter((call) => call.store === "meta");
    assert.deepEqual(
      metaCalls.map((call) => [call.method, call.key]),
      [
        ["get", "generation"],
        ["get", "lifetime"],
        ["get", "workspace"],
        ["put", undefined],
      ],
    );
    assert.equal(created.revision, 1);
    const versionOne = commitToken(created);

    spy.clear();
    await store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, versionOne),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA1),
          expected: versionOne,
          value: pupil("Ola 1a"),
        },
      ],
    });
    assert.deepEqual(stores(spy.calls), [
      "batches",
      "lifecycles",
      "memberships",
      "meta",
      "profiles",
      "scopes",
    ]);
    assertNoFullScans(spy.calls);
    assert.equal(
      spy.calls.filter((call) => call.store === "profiles" && call.method === "put").length,
      1,
    );
    assert.deepEqual(
      spy.calls
        .filter((call) => call.store === "profiles" && call.method === "get")
        .map((call) => call.key),
      [[groupA, participantA1]],
    );

    spy.clear();
    await store.transact({
      fence: store.fence,
      guards: groupProfileGuards(groupA, versionOne),
      changes: [
        {
          op: "put",
          target: profileRef(groupA, participantA2),
          expected: versionOne,
          value: pupil("Ola 2a", 2),
        },
      ],
    });
    assert.deepEqual(stores(spy.calls), [
      "batches",
      "lifecycles",
      "memberships",
      "meta",
      "profiles",
      "scopes",
    ]);
    assertNoFullScans(spy.calls);
    assert.equal(
      spy.calls.filter((call) => call.store === "profiles" && call.method === "put").length,
      1,
    );
    assert.deepEqual(
      spy.calls
        .filter((call) => call.store === "profiles" && call.method === "get")
        .map((call) => call.key),
      [[groupA, participantA2]],
    );
  } finally {
    spy.restore();
  }
});

test("keeps draw and timer edits on their own owners", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const admin = await ctx.open();
    const store = admin.store;
    await store.transact({
      fence: store.fence,
      guards: [],
      changes: [
        ...groupInitChanges(groupA, participantA1, "Ola 1"),
        ...groupInitChanges(groupB, participantB1, "Kasia 1"),
      ],
    });
    const existingScope = await store.read(scopeRef(groupA));
    assert.ok(existingScope);
    const versionOne = existingScope.version;
    const existingTimer = await store.read(timerRef());
    assert.ok(existingTimer);

    spy.clear();
    await store.transact({
      fence: store.fence,
      guards: groupDrawGuards(groupA, versionOne),
      changes: [
        {
          op: "put",
          target: drawRef(groupA),
          expected: versionOne,
          value: draw(participantA1),
        },
      ],
    });
    assert.deepEqual(stores(spy.calls), [
      "batches",
      "draws",
      "lifecycles",
      "memberships",
      "meta",
      "orders",
      "scopes",
      "sessions",
    ]);
    assert.deepEqual(
      spy.calls
        .filter((call) => call.store === "draws" && call.method === "get")
        .map((call) => call.key),
      [groupA],
    );
    assert.ok(spy.calls.every((call) => call.method !== "getAll"));
    assert.ok(spy.calls.every((call) => call.method !== "clear"));

    spy.clear();
    const firstTimer = await store.transact({
      fence: store.fence,
      guards: [],
      changes: [
        {
          op: "put",
          target: timerRef(),
          expected: existingTimer.version,
          value: {
            status: "stopped",
            settings: { ...existingTimer.value.settings, workMs: 70_000 },
          },
        },
      ],
    });
    assert.deepEqual(stores(spy.calls), ["batches", "meta", "timers"]);
    assert.deepEqual(
      spy.calls
        .filter((call) => call.store === "timers" && call.method === "get")
        .map((call) => call.key),
      ["workspace"],
    );
    assert.ok(spy.calls.every((call) => call.method !== "getAll"));
    assert.ok(spy.calls.every((call) => call.method !== "clear"));

    spy.clear();
    await store.transact({
      fence: store.fence,
      guards: [{ target: drawRef(groupB), expected: versionOne }],
      changes: [
        {
          op: "put",
          target: timerRef(),
          expected: commitToken(firstTimer),
          value: {
            status: "stopped",
            settings: { ...existingTimer.value.settings, workMs: 80_000 },
          },
        },
      ],
    });
    assert.deepEqual(stores(spy.calls), ["batches", "draws", "meta", "timers"]);
    assert.deepEqual(
      spy.calls
        .filter((call) => call.store === "timers" && call.method === "get")
        .map((call) => call.key),
      ["workspace"],
    );
    const drawGets = spy.calls
      .filter((call) => call.store === "draws" && call.method === "get")
      .map((call) => call.key);
    assert.ok(drawGets.length >= 1);
    assert.ok(drawGets.every((key) => key === groupB));
    assert.ok(spy.calls.every((call) => call.store !== "draws" || call.key === groupB));
    assert.ok(spy.calls.every((call) => call.method !== "getAll"));
    assert.ok(spy.calls.every((call) => call.method !== "clear"));
  } finally {
    spy.restore();
  }
});

test("uses indexed owner ranges for scoped list reads", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const admin = await ctx.open();
    const store = admin.store;
    const setupChanges: RecordChange[] = [
      ...groupInitChanges(groupA, participantA1, "Ola 1").map((change) =>
        change.target.kind === "membership"
          ? {
              op: "put" as const,
              target: change.target,
              expected: "absent" as const,
              value: membershipValue([participantA1, participantA2]),
            }
          : change.target.kind === "order"
            ? {
                op: "put" as const,
                target: change.target,
                expected: "absent" as const,
                value: orderValue([participantA1, participantA2]),
              }
            : change,
      ),
      {
        op: "put",
        target: profileRef(groupA, participantA2),
        expected: "absent",
        value: pupil("Ola 2", 2),
      },
      ...groupInitChanges(groupB, participantB1, "Kasia 1"),
    ];
    await store.transact({
      fence: store.fence,
      guards: [],
      changes: setupChanges,
    });

    spy.clear();
    const readPupil = await store.read(profileRef(groupA, participantA1));
    assert.equal(readPupil?.value.displayName, "Ola 1");
    assert.deepEqual(stores(spy.calls), ["meta", "profiles"]);
    assert.deepEqual(
      spy.calls.filter((call) => call.store === "profiles").map((call) => [call.method, call.key]),
      [["get", [groupA, participantA1]]],
    );

    spy.clear();
    const pupils = await store.list({ kind: "profile", groupId: groupA });
    assert.deepEqual(
      pupils.map((row) => row.value.displayName),
      ["Ola 1", "Ola 2"],
    );
    assert.deepEqual(stores(spy.calls), ["meta", "profiles"]);
    const pupilQueries = spy.calls.filter((call) => call.store === "profiles");
    assert.ok(pupilQueries.length > 0);
    assert.ok(
      pupilQueries.every(
        (call) =>
          call.method !== "clear" &&
          call.range !== undefined &&
          call.range.lower === groupA &&
          call.range.upper === groupA,
      ),
      JSON.stringify(pupilQueries),
    );
    assert.ok(
      pupilQueries.some((call) => call.index === "groupId"),
      JSON.stringify(pupilQueries),
    );
  } finally {
    spy.restore();
  }
});

test("lists enrolled pending commits without loading unrelated record tables", async (t) => {
  const ctx = createTestContext(t);
  const spy = installIdbSpy();
  try {
    const admin = await ctx.open(
      { kind: "enrolled", workspaceId: workspaceA },
      { generation: generationA },
    );
    const committed = await admin.store.transact({
      fence: admin.store.fence,
      guards: [],
      changes: groupInitChanges(groupA, participantA1, "Ola 1"),
    });
    const version = commitToken(committed);
    spy.clear();
    const pending = await admin.listPending();
    assert.deepEqual(
      pending.map((row) => row.batchId),
      [version],
    );
    assert.ok(bytesToText(pending[0]!.bytes).startsWith(`fixture:${generationA}:${version}`));
    assert.deepEqual(stores(spy.calls), ["meta", "pending"]);
    assert.ok(spy.calls.every((call) => call.method !== "clear"));
  } finally {
    spy.restore();
  }
});
