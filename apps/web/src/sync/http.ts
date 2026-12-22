import * as v from "valibot";
import { listenForChanges } from "./changes.ts";
import {
  checkSubmission,
  DeliveryError,
  type BatchIdentity,
  type ChangeEvent,
  type ReplicaSnapshot,
} from "./delivery.ts";
import {
  apiOrigin,
  ApiError,
  counter,
  csrf,
  generation,
  request,
  exclusive,
  uuid,
  type Enrollment,
} from "../features/sync/transport/http.ts";
import { validateUuidField } from "../classroom/records.ts";
import type { StoreAdmin, StoredRecord } from "../storage/types.ts";
import type { components } from "./contract.d.ts";

type Contracts = components["schemas"];
export type Snapshot = ReplicaSnapshot;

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
  // The replica validates each row together with its record-specific dependencies.
  records: v.array(v.unknown()),
  deleted: v.array(v.unknown()),
} satisfies Record<keyof Contracts["Pull"], unknown>);

function snapshot(input: unknown, workspaceId: string, generation?: string, cursor = 0): Snapshot {
  const parsed = v.safeParse(pull, input);
  if (!parsed.success) throw new DeliveryError("invalid");
  const data = parsed.output;
  if (data.workspaceId !== workspaceId) throw new DeliveryError("revoked");
  if ((generation && data.generation !== generation) || data.cursor < cursor)
    throw new DeliveryError("generation");
  return {
    generation: data.generation,
    cursor: data.cursor,
    records: data.records,
    deleted: data.deleted,
  };
}

type Binding = { scope: Enrollment; admin: StoreAdmin };

async function send(
  path: string,
  signal?: AbortSignal,
  post?: {
    bytes: Uint8Array;
    binding?: Binding;
    expected: { batchId: string } | { revision: number };
  },
) {
  try {
    if (!post) return await (await request(`sync/${path}`, { signal })).json();
    const { bytes, binding, expected } = post;
    const token = await csrf(signal);
    const dispatch = async () => {
      if (binding) await checkSubmission(binding.admin, expected);
      signal?.throwIfAborted();
      // Release the account lock as soon as fetch starts so offline logout never waits for a reply.
      const response = request(`sync/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: new Uint8Array(bytes),
      });
      return { response };
    };
    // Initial enrollment already owns the account lock.
    const { response } = await (binding ? exclusive(binding.scope, dispatch) : dispatch());
    return await (await response).json();
  } catch (error) {
    if (error instanceof ApiError && path !== "replace") {
      if (error.status === 401) throw new DeliveryError("revoked");
      if (error.status === 409)
        throw new DeliveryError(error.code === "generation" ? "generation" : "conflict");
      if ([400, 413, 415, 422].includes(error.status)) throw new DeliveryError("invalid");
    }
    throw error;
  }
}

/** The workspace in every request fences late responses and changes of session cookie. */
export function transport(workspaceId: string, binding?: Binding) {
  validateUuidField(workspaceId, "workspaceId");
  async function read(generation?: string, cursor = 0, signal?: AbortSignal) {
    const query = new URLSearchParams({ workspaceId, cursor: String(cursor) });
    if (generation) query.set("generation", generation);
    return snapshot(await send(`pull?${query}`, signal), workspaceId, generation, cursor);
  }

  async function submit(
    bytes: Uint8Array,
    batchId: string,
    revision?: number,
    signal?: AbortSignal,
  ) {
    const path = revision === undefined ? "write" : "replace";
    const expected = revision === undefined ? { batchId } : { revision };
    const result: Contracts["Receipt"] = v.parse(
      receipt,
      await send(path, signal, { bytes, binding, expected }),
    );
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
    async write(bytes: Uint8Array, batch: BatchIdentity, signal?: AbortSignal) {
      if (batch.workspaceId !== workspaceId) throw new DeliveryError("revoked");
      const result = await submit(bytes, batch.batchId, undefined, signal);
      if (result.generation !== batch.generation) throw new DeliveryError("generation");
    },
    async replace(
      generation: string,
      cursor: number,
      records: readonly Pick<StoredRecord, "target" | "value">[],
      revision: number,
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
      const result = await retryOnce(() => submit(bytes, batchId, revision));
      return retryOnce(() => read(result.generation));
    },
  };
}
