import { createSignal } from "solid-js";
import { persistence, watchStorage } from "./browser-storage.ts";

const [showSaveNotice, setShowSaveNotice] = createSignal(false);
export { showSaveNotice };

/** Recheck after interactions settle and validate the same guards at installation time. */
export function watchTabSaves(options: {
  busy: () => boolean;
  hasDraft: () => boolean;
  adopt: (canApply: () => boolean) => Promise<boolean>;
}) {
  let checking = false;
  let requested = false;
  return watchStorage(async () => {
    requested = true;
    if (checking) return;
    checking = true;
    try {
      while (requested) {
        requested = false;
        if (options.busy()) {
          setShowSaveNotice(false);
          continue;
        }
        if (!options.hasDraft()) {
          await options.adopt(() => !options.busy() && !options.hasDraft());
        }
        const newer = options.hasDraft() && (await persistence.hasNewerSave());
        setShowSaveNotice(newer && !options.busy() && options.hasDraft());
      }
    } finally {
      checking = false;
    }
  });
}
