import { openClassroomStore } from "../../../src/storage/index.ts";
import { createClassGroup, renameGroup } from "../../../src/features/participants/index.ts";

/** Each tab opens its own handle. Playwright supplies a disposable browser profile. */
async function open() {
  const admin = await openClassroomStore({ kind: "unpaired" });
  const { store } = admin;
  window.addEventListener("pagehide", () => admin.close(), { once: true });
  return {
    create: () => createClassGroup(store, "7A", ["Ola", "Ola"]),
    async rename(id: string) {
      await renameGroup(store, await store.readGroup(id), "7B");
    },
    async roster(id: string) {
      const group = await store.readGroup(id);
      return { name: group.name.value.name, ids: group.order.value.participantIds };
    },
    watch(id: string) {
      return new Promise<void>((ready, reject) => {
        const stop = store.subscribeGroup(
          id,
          (group) => {
            if (!group) return;
            document.title = group.name.value.name ?? "";
            ready();
          },
          { onError: reject },
        );
        window.addEventListener("pagehide", stop, { once: true });
      });
    },
    exportCopy: () => admin.exportBackup(),
    restore: (text: string) => admin.previewBackup(text).restore(),
  };
}
declare global {
  interface Window {
    classroom: ReturnType<typeof open>;
  }
}
window.classroom = open();
