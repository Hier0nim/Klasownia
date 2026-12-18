import type { Enrollment } from "../replica/commands.ts";

export const otherDraft = "Najpierw zapisz lub odrzuć zmiany w innej karcie.";

// A lock advertises only the presence of a draft, never its contents. Closing the tab releases it.
let ownLock: string | undefined;
function prefix(scope: Enrollment) {
  return `klasownia-draft:${scope.enrollmentId}:`;
}

/** Hold a tab-specific lock until the edit is saved or discarded. */
export function markDraft(scope: Enrollment) {
  ownLock ??= prefix(scope) + crypto.randomUUID();
  let release!: () => void;
  const draft = new Promise<void>((resolve) => {
    release = resolve;
  });
  void navigator.locks.request(ownLock, () => draft);
  return release;
}

/** This tab can explicitly export or discard its own failed save, but not another tab's. */
export async function anotherTabHasDraft(scope: Enrollment) {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].some(
    ({ name }) => name !== ownLock && name?.startsWith(prefix(scope)),
  );
}
