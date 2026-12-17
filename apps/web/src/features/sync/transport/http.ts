import { enrollmentSchema } from "../../../app/pending-edits.ts";
import { retryDeadline } from "../shared/deadlines.ts";
import * as v from "valibot";
import { parseSavedJson } from "../../../app/workspace-data.ts";
import { sameJson, splitDocuments, type TeachingData } from "../../../app/teaching-documents.ts";
import type { Enrollment } from "../replica/commands.ts";
import { counter, headSchema, readSnapshot, uuid, type Snapshot } from "../replica/rows.ts";

/** Local rehearsal only. No configured origin means no sign-in controls or requests. */
const configured: string | undefined = import.meta.env.VITE_SYNC_API_ORIGIN;
export const apiOrigin =
  configured &&
  /^https:\/\/(localhost|127\.0\.0\.1):\d+$/.test(configured) &&
  ["localhost", "127.0.0.1"].includes(location.hostname)
    ? configured
    : "";
export const key = "klasownia-enrollment";
const adoptionKey = "klasownia-adoption";
const pendingLogout = "klasownia-logout";
const scopeSchema = v.strictObject({
  ...enrollmentSchema.entries,
  origin: v.literal(apiOrigin),
});
export function enrollment(): Enrollment | undefined {
  if (!apiOrigin) return;
  try {
    if (localStorage.getItem(pendingLogout)) return;
    const value = localStorage.getItem(key);
    if (value) return v.parse(scopeSchema, parseSavedJson(value));
  } catch {
    /* Keep the independent local workspace available if browser storage is blocked. */
  }
}
export function current(scope: Enrollment | undefined) {
  return !logoutPending() && sameJson(enrollment(), scope);
}
/** Publish the binding. The caller owns navigation, including draft checks after replay. */
export function activate(scope: Enrollment, previous?: Enrollment) {
  if (!current(previous)) throw new Error("Enrollment changed");
  localStorage.setItem(key, JSON.stringify(v.parse(scopeSchema, scope)));
  localStorage.removeItem(adoptionKey);
}

// Only the lock holder issues HTTP requests. Local logout can invalidate its work mid-fetch.
let active: { scope?: Enrollment } | undefined;
function checkActive() {
  if (active && !current(active.scope)) throw new Error("Enrollment changed");
}

/** Serialize cookie changes and one outstanding immutable attempt across tabs. */
export async function exclusive<T>(scope: Enrollment | undefined, work: () => Promise<T>) {
  // Firefox reports exceptions escaping a lock callback as uncaught page errors.
  const result = await navigator.locks.request("klasownia-sync", async () => {
    try {
      if (!scope) await finishLogout();
      active = { scope };
      checkActive();
      return { ok: true, value: await work() } as const;
    } catch (error) {
      return { ok: false, error } as const;
    } finally {
      active = undefined;
    }
  });
  if (!result.ok) throw result.error;
  return result.value;
}
export class ApiError extends Error {
  status: number;
  code?: string;
  path?: string;
  retryAt?: number;
  constructor(status: number, code?: string, path?: string, retryAt?: number) {
    super("API request failed");
    this.status = status;
    this.code = code;
    this.path = path;
    this.retryAt = retryAt;
  }
}
export async function request(path: string, options: RequestInit = {}) {
  if (!apiOrigin) throw new Error("Sync disabled");
  checkActive();
  // A grant can set a cookie even if its response is lost. Resume via the server head,
  // never infer upload permission from this local marker.
  const authenticating =
    !active?.scope &&
    [
      "auth/pairing/approve",
      "auth/pairing/complete",
      "auth/email/verify",
      "auth/recovery/use",
    ].includes(path);
  const previous = authenticating ? localStorage.getItem(adoptionKey) : null;
  if (authenticating)
    rememberAdoption(path === "auth/pairing/approve" || path === "auth/email/verify");
  const response = await fetch(`${apiOrigin}/api/${path}`, {
    ...options,
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  checkActive();
  if (authenticating && (!response.ok || response.status === 202)) {
    if (previous) localStorage.setItem(adoptionKey, previous);
    else localStorage.removeItem(adoptionKey);
  }
  if (!response.ok) {
    const retryAt = retryDeadline(response.headers.get("Retry-After"));
    const result = v.safeParse(
      v.object({ code: v.optional(v.string()), error: v.optional(v.string()) }),
      await response.json().catch(() => null),
    );
    throw new ApiError(
      response.status,
      result.success ? (result.output.code ?? result.output.error) : undefined,
      path,
      retryAt,
    );
  }
  return response;
}
export async function csrf() {
  return v.parse(v.object({ token: v.string() }), await (await request("auth/csrf")).json()).token;
}
export async function post(path: string, body?: string, active?: () => boolean) {
  const token = await csrf();
  if (active && !active()) throw new Error("Dialog dismissed");
  return request(path, {
    method: "POST",
    body,
    headers: { "X-CSRF-Token": token, "Content-Type": "application/json" },
  });
}
export async function devices() {
  return v.parse(
    v.array(
      v.object({
        id: uuid,
        isCurrent: v.boolean(),
        createdAt: v.string(),
        name: v.nullable(v.string()),
      }),
    ),
    await (await request("auth/devices")).json(),
  );
}
/** These permissions are session-specific and never part of a teaching snapshot. */
export async function head() {
  return v.parse(
    v.object({ ...headSchema.entries, emailLinked: v.boolean(), canInitialUpload: v.boolean() }),
    await (await request("sync/")).json(),
  );
}
export async function destination() {
  const { workspaceId, generation, cursor, canInitialUpload } = await head();
  const current = (await devices()).filter((d) => d.isCurrent);
  if (current.length !== 1) throw new Error("No current device");
  return { workspaceId, generation, cursor, canInitialUpload, deviceId: current[0].id };
}
export type Destination = Awaited<ReturnType<typeof destination>>;
export async function pull(scope: Enrollment, previous?: Snapshot) {
  const { workspaceId, deviceId, generation } = scope;
  const query = new URLSearchParams({ workspaceId, deviceId, generation: String(generation) });
  if (previous) query.set("after", String(previous.cursor));
  const response = await request(`sync/teaching?${query}`);
  const input = parseSavedJson(await response.text());
  try {
    return readSnapshot(input, scope, previous);
  } catch (error) {
    // An accepted no-op (for example unchanged attendance) advances only the head.
    if (previous && v.parse(headSchema, input).cursor > previous.cursor) {
      const full = await pullFull(scope);
      if (full.rows.cursor >= v.parse(headSchema, input).cursor) return full;
    }
    throw error;
  }
  async function pullFull(scope: Enrollment) {
    query.delete("after");
    const full = await request(`sync/teaching?${query}`);
    return readSnapshot(parseSavedJson(await full.text()), scope);
  }
}
export async function send(path: string, body: string, mutationId: string, generation: number) {
  const response = await post("sync/" + path, body);
  return v.parse(
    v.strictObject({
      mutationId: v.literal(mutationId),
      generation: v.literal(generation),
      cursor: counter,
    }),
    await response.json(),
  ).cursor;
}
/** The full-transfer endpoint alone accepts the split offline save. */
export function transferBody(
  target: Destination,
  data: TeachingData,
  mutationId = crypto.randomUUID(),
) {
  const { workspaceId, generation, cursor } = target;
  const documents = Array.from(splitDocuments(data), ([key, contents]) => ({
    key,
    version: 1,
    contents,
  }));
  return {
    mutationId,
    body: JSON.stringify({ workspaceId, generation, baseCursor: cursor, mutationId, documents }),
  };
}

const adoptionSchema = v.strictObject({
  origin: v.literal(apiOrigin),
  adoptionId: uuid,
  deviceId: v.optional(uuid),
  owner: v.boolean(),
});
/** Record authentication separately from permission to open or upload the local workspace. */
export function adoption() {
  const saved = localStorage.getItem(adoptionKey);
  return saved ? v.parse(adoptionSchema, parseSavedJson(saved)) : undefined;
}
export function rememberAdoption(owner: boolean, deviceId?: string) {
  const next = { origin: apiOrigin, adoptionId: crypto.randomUUID(), owner, deviceId };
  localStorage.setItem(adoptionKey, JSON.stringify(next));
  return next;
}
/** A 401 ends an incomplete login, not a newer login in another tab. */
export function expireAdoption(expected: NonNullable<ReturnType<typeof adoption>>) {
  if (current(undefined) && sameJson(adoption(), expected)) localStorage.removeItem(adoptionKey);
}
export function cancelAdoption(expected: NonNullable<ReturnType<typeof adoption>>) {
  if (!expected.deviceId || !current(undefined) || !sameJson(adoption(), expected))
    throw new Error("Different session");
  localStorage.setItem(pendingLogout, JSON.stringify(expected));
  location.reload();
}

/** The cookie is HttpOnly. A durable device fence takes effect before network logout. */
export function clearEnrollment(scope: Enrollment, logout: boolean) {
  if (!sameJson(enrollment(), scope)) return false;
  if (logout) localStorage.setItem(pendingLogout, JSON.stringify(scope));
  localStorage.removeItem(key);
  return true;
}
export function forget(scope: Enrollment, logout: boolean) {
  if (clearEnrollment(scope, logout)) location.reload();
}
export function logoutPending() {
  try {
    return Boolean(apiOrigin && localStorage.getItem(pendingLogout));
  } catch {
    return false;
  }
}
async function finishLogout() {
  const value = localStorage.getItem(pendingLogout);
  if (!value) return;
  const old = v.parse(v.union([scopeSchema, adoptionSchema]), parseSavedJson(value));
  if ("adoptionId" in old && !sameJson(old, adoption())) throw new Error("Different session");
  try {
    const current = (await devices()).find((device) => device.isCurrent);
    if (current && current.id === old.deviceId) await post("auth/logout");
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  if (localStorage.getItem(pendingLogout) === value) {
    localStorage.removeItem(pendingLogout);
    if ("adoptionId" in old) localStorage.removeItem(adoptionKey);
  }
}
