import { GenerationMismatchError } from "./errors.ts";
import { initializeWorkspace } from "./schema.ts";
import { getStoreBackend } from "./store.ts";
import type { StoreAdmin } from "./types.ts";

/** Clear only the reviewed replica. Rotate its generation to fence other open tabs. */
export async function eraseReplica(admin: StoreAdmin, revision: number) {
  const { db, generation, workspaceId, assertOpen } = getStoreBackend(admin);
  if (!workspaceId) throw new GenerationMismatchError();
  await db.transaction("rw", db.tables, async (tx) => {
    assertOpen();
    const binding = await db.meta.get("generation");
    const local = await db.meta.get("workspace");
    if (
      binding?.id !== "generation" ||
      binding.generation !== generation ||
      local?.id !== "workspace" ||
      local.revision !== revision
    )
      throw new GenerationMismatchError();
    for (const table of db.tables) await table.clear();
    await initializeWorkspace(tx, crypto.randomUUID());
  });
}
