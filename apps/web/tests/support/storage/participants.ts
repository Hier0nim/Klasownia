import type {
  ClassroomStore,
  DrawRecord,
  RecordChange,
  ScopeRecord,
} from "../../../src/storage/index.ts";
import {
  uuid,
  emptyDivision,
  divisionRef,
  emptyDraw,
  drawRef,
  lifecycleRef,
  lifecycleValue,
  membershipRef,
  membershipValue,
  nameRef,
  nameValue,
  orderRef,
  orderValue,
  profileRef,
  profileValue,
  scopeRef,
  sessionRef,
  sessionValue,
} from "../records.ts";
import { observeGroup } from "../../../src/features/participants/index.ts";
import { requiredGuardsForChanges } from "../../../src/features/participants/model.ts";

export interface SeedPerson {
  readonly id: string;
  readonly displayName: string;
  readonly label: number;
}

export interface SeedGroupOptions {
  readonly groupId: string;
  readonly scope?: ScopeRecord;
  readonly name?: string | null;
  readonly members: readonly SeedPerson[];
  readonly guests?: readonly SeedPerson[];
  readonly absentIds?: readonly string[];
  readonly draw?: DrawRecord;
}

export function idSequence(start: number): () => string {
  let next = start;
  return () => uuid(next++);
}

export async function seedGroup(store: ClassroomStore, options: SeedGroupOptions): Promise<void> {
  const scope = options.scope ?? { scope: "class", tool: null };
  const name =
    options.name === undefined
      ? scope.scope === "quick"
        ? null
        : scope.scope === "class"
          ? "Klasa"
          : "Lista"
      : options.name;
  const memberIds = options.members.map((person) => person.id);
  const guestIds = (options.guests ?? []).map((person) => person.id);
  const changes: RecordChange[] = [
    {
      op: "put",
      target: scopeRef(options.groupId),
      expected: "absent",
      value: scope,
    },
    {
      op: "put",
      target: lifecycleRef(options.groupId),
      expected: "absent",
      value: lifecycleValue("active"),
    },
    {
      op: "put",
      target: nameRef(options.groupId),
      expected: "absent",
      value: nameValue(name),
    },
    {
      op: "put",
      target: membershipRef(options.groupId),
      expected: "absent",
      value: membershipValue(memberIds),
    },
    {
      op: "put",
      target: orderRef(options.groupId),
      expected: "absent",
      value: orderValue(memberIds),
    },
    {
      op: "put",
      target: sessionRef(options.groupId),
      expected: "absent",
      value: sessionValue(options.absentIds ?? [], guestIds),
    },
    {
      op: "put",
      target: drawRef(options.groupId),
      expected: "absent",
      value: options.draw ?? emptyDraw(),
    },
    {
      op: "put",
      target: divisionRef(options.groupId),
      expected: "absent",
      value: emptyDivision(),
    },
    ...options.members.map((person): RecordChange => ({
      op: "put",
      target: profileRef(options.groupId, person.id),
      expected: "absent",
      value: profileValue(person.displayName, false, person.label),
    })),
    ...(options.guests ?? []).map((person): RecordChange => ({
      op: "put",
      target: profileRef(options.groupId, person.id),
      expected: "absent",
      value: profileValue(person.displayName, true, person.label),
    })),
  ];
  await store.transact({ fence: store.fence, guards: [], changes });
}

export async function setDraw(
  store: ClassroomStore,
  groupId: string,
  draw: DrawRecord,
): Promise<void> {
  const snapshot = await observeGroup(store, groupId);
  const changes: readonly RecordChange[] = [
    {
      op: "put",
      target: drawRef(groupId),
      expected: snapshot.draw.version,
      value: draw,
    },
  ];
  await store.transact({
    fence: snapshot.fence,
    guards: requiredGuardsForChanges(snapshot, changes),
    changes,
  });
}
