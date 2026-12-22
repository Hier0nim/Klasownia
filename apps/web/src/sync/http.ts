import * as v from "valibot";
import { listenForChanges } from "./changes.ts";
import type { ChangeEvent } from "./delivery.ts";
import {
  apiOrigin,
  ApiError,
  counter,
  csrf,
  generation,
  request,
  uuid,
} from "../features/sync/transport/http.ts";
import {
  isRemovableRef,
  parseRecordValueForTarget,
  refKey,
  validateRecordRef,
  validateUuidField,
} from "../classroom/records.ts";
import type { RecordGuard, StoredRecord } from "../storage/types.ts";
import type { components } from "./contract.d.ts";

type Contracts = components["schemas"];
export interface Snapshot {
  generation: string;
  cursor: number;
  records: StoredRecord[];
  deleted: RecordGuard[];
}

const receipt = v.strictObject({
  workspaceId: uuid,
  generation: uuid,
  batchId: uuid,
  cursor: counter,
});
const pull = v.strictObject({
  workspaceId: uuid,
  generation,
  cursor: counter,
  records: v.array(
    v.strictObject({ kind: v.string(), target: v.unknown(), value: v.unknown(), version: uuid }),
  ),
  deleted: v.array(v.strictObject({ target: v.unknown(), expected: uuid })),
});

function snapshot(input: unknown, workspaceId: string, generation?: string, cursor = 0): Snapshot {
  const data = v.parse(pull, input);
  if (data.workspaceId !== workspaceId) throw new Error("revoked");
  if ((generation && data.generation !== generation) || data.cursor < cursor)
    throw new Error("generation");
  const seen = new Set<string>();
  function address(value: unknown) {
    const target = validateRecordRef(value, "target");
    const key = refKey(target);
    if (seen.has(key)) throw new Error("Duplicate record");
    seen.add(key);
    return target;
  }
  const records = data.records.map((row): StoredRecord => {
    const target = address(row.target);
    if (row.kind !== target.kind) throw new Error("Wrong record kind");
    return {
      kind: target.kind,
      target,
      value: parseRecordValueForTarget(target, row.value, row.kind),
      version: validateUuidField(row.version, "version"),
    } as StoredRecord;
  });
  const deleted = data.deleted.map((row) => {
    const target = address(row.target);
    if (!isRemovableRef(target)) throw new Error("Invalid deletion");
    return { target, expected: validateUuidField(row.expected, "version") };
  });
  return { generation: data.generation, cursor: data.cursor, records, deleted };
}

async function send(path: string, bytes?: Uint8Array) {
  try {
    const options = bytes && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": await csrf() },
      body: new Uint8Array(bytes),
    };
    return await (await request(`sync/${path}`, options)).json();
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) throw new Error("revoked");
      if (error.status === 409)
        throw new Error(error.code === "generation" ? "generation" : "conflict");
      if ([400, 413, 415, 422].includes(error.status)) throw new Error("invalid");
    }
    throw error;
  }
}

/** The workspace in every request fences late responses and changes of session cookie. */
export function transport(workspaceId: string) {
  validateUuidField(workspaceId, "workspaceId");
  async function read(generation?: string, cursor = 0) {
    const query = new URLSearchParams({ workspaceId, cursor: String(cursor) });
    if (generation) query.set("generation", generation);
    return snapshot(await send(`pull?${query}`), workspaceId, generation, cursor);
  }

  async function submit(path: "write" | "replace", bytes: Uint8Array, batchId: string) {
    const result: Contracts["Receipt"] = v.parse(receipt, await send(path, bytes));
    if (result.workspaceId !== workspaceId || result.batchId !== batchId)
      throw new Error("Wrong receipt");
    return result;
  }

  return {
    listen(notify: (event: ChangeEvent) => void) {
      if (import.meta.env.VITE_SYNC_HINTS === "false") return () => {};
      return listenForChanges(apiOrigin, workspaceId, notify);
    },
    snapshot: () => read(),
    pull: read,
    async write(bytes: Uint8Array) {
      // Parse only for receipt correlation. Retries send the original bytes verbatim.
      const batch = JSON.parse(new TextDecoder().decode(bytes));
      if (batch.workspaceId !== workspaceId) throw new Error("revoked");
      const result = await submit("write", bytes, batch.batchId);
      if (result.generation !== batch.generation) throw new Error("generation");
    },
    async replace(
      generation: string,
      cursor: number,
      records: readonly Pick<StoredRecord, "target" | "value">[],
    ) {
      const batchId = crypto.randomUUID();
      const body = {
        workspaceId,
        generation,
        cursor,
        batchId,
        records: records.map(({ target, value }) => ({ target, value })),
      } satisfies Contracts["Replacement"];
      const bytes = new TextEncoder().encode(JSON.stringify(body));
      // The server may have committed even if the connection closed before its reply.
      async function retryOnce<T>(operation: () => Promise<T>) {
        try {
          return await operation();
        } catch (error) {
          if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
          return operation();
        }
      }
      const result = await retryOnce(() => submit("replace", bytes, batchId));
      return retryOnce(() => read(result.generation));
    },
  };
}
