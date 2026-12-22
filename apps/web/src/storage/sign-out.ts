import { GenerationMismatchError } from "./errors.ts";
import { initializeWorkspace } from "./schema.ts";
import { getStoreBackend } from "./store.ts";
import type { StoreAdmin } from "./types.ts";

/** Clear only the reviewed replica. Rotate generation and lifetime to fence other open tabs. */
export async function eraseReplica(admin: StoreAdmin, revision: number) {
  const { db, workspaceId, assertLifetime } = getStoreBackend(admin);
  if (!workspaceId) throw new GenerationMismatchError();
  await db.transaction("rw", db.tables, async (tx) => {
    await assertLifetime();
    const local = await db.meta.get("workspace");
    if (local?.id !== "workspace" || local.revision !== revision)
      throw new GenerationMismatchError();
    for (const table of db.tables) await table.clear();
    await initializeWorkspace(tx, crypto.randomUUID());
  });
}
