import { retryDeadline } from "../shared/deadlines.ts";
import * as v from "valibot";
import { parseSavedJson } from "../../../app/workspace-data.ts";
import { syncApiOrigin } from "./origin.ts";

export const apiOrigin = syncApiOrigin(location.origin, import.meta.env.VITE_SYNC_API_ORIGIN);
export const key = "klasownia-enrollment";
const adoptionKey = "klasownia-adoption";
const pendingLogout = "klasownia-logout";
export const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const uuid = v.pipe(
  v.string(),
  v.uuid(),
  v.notValue("00000000-0000-0000-0000-000000000000"),
);
/** The server uses a zero UUID before the first authoritative upload. */
export const generation = v.pipe(v.string(), v.uuid());
export const headSchema = v.object({ workspaceId: uuid, generation, cursor: counter });
const scopeSchema = v.strictObject({
  workspaceId: uuid,
  generation,
  deviceId: uuid,
  enrollmentId: uuid,
  origin: v.literal(apiOrigin),
});
/** Durable shared logout marker. Revision fences erase recovery from newer edits. */
const logoutScopeSchema = v.strictObject({
  ...scopeSchema.entries,
  revision: counter,
  lifetime: uuid,
});
export type Enrollment = v.InferOutput<typeof scopeSchema>;

/** Bindings contain only primitive fields. JSON field order can vary between tabs. */
function sameBinding(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
) {
  if (!a || !b) return a === b;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => a[key] === b[key])
  );
}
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
  return !logoutPending() && sameBinding(enrollment(), scope);
}
/** Publish the binding. The caller owns navigation, including draft checks after replay. */
export function activate(scope: Enrollment, previous?: Enrollment) {
  if (!current(previous)) throw new Error("Enrollment changed");
  localStorage.setItem(key, JSON.stringify(v.parse(scopeSchema, scope)));
  localStorage.removeItem(adoptionKey);
}

// Local logout can invalidate an authentication flow while its request is in flight.
let active: { scope?: Enrollment } | undefined;
function checkActive() {
  if (active && !current(active.scope)) throw new Error("Enrollment changed");
}

async function withAccountLock<T>(work: () => Promise<T>) {
  // Firefox reports exceptions escaping a lock callback as uncaught page errors.
  const result = await navigator.locks.request("klasownia-sync", async () => {
    try {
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

/** Serialize account changes and the start of submissions using that enrollment. */
export function exclusive<T>(scope: Enrollment | undefined, work: () => Promise<T>) {
  return withAccountLock(async () => {
    if (!scope) await finishLogout();
    active = { scope };
    checkActive();
    return work();
  });
}

/** Read the logout marker only after any initiating tab has committed or rolled back. */
export function resumeLogout(recoverLocal: () => Promise<void>) {
  return withAccountLock(async () => {
    await recoverLocal();
    await finishLogout();
  });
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
  if (navigator.onLine === false) throw new TypeError("Offline");
  checkActive();
  const timeout = AbortSignal.timeout(120000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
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
    signal,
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
export async function csrf(signal?: AbortSignal) {
  const response = await request("auth/csrf", signal ? { signal } : {});
  return v.parse(v.object({ token: v.string() }), await response.json()).token;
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
export async function devices(signal?: AbortSignal) {
  return v.parse(
    v.array(
      v.object({
        id: uuid,
        isCurrent: v.boolean(),
        createdAt: v.string(),
        name: v.nullable(v.string()),
      }),
    ),
    await (await request("auth/devices", { signal })).json(),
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
  if (current(undefined) && sameBinding(adoption(), expected)) localStorage.removeItem(adoptionKey);
}
export function fenceAdoptionLogout(expected: NonNullable<ReturnType<typeof adoption>>) {
  if (!expected.deviceId || !current(undefined) || !sameBinding(adoption(), expected))
    throw new Error("Different session");
  localStorage.setItem(pendingLogout, JSON.stringify(expected));
}

/** Write durable shared logout intent before erasure; the marker stays until network logout. */
export function fenceEnrollmentLogout(
  scope: Enrollment,
  revision: number,
  lifetime: string,
): string {
  if (!current(scope)) throw new Error("Enrollment changed");
  const value = JSON.stringify(v.parse(logoutScopeSchema, { ...scope, revision, lifetime }));
  localStorage.setItem(pendingLogout, value);
  return value;
}

/** Drop only the marker written by a failed logout attempt so the binding stays usable. */
export function releaseLogoutMarker(expected: string) {
  if (localStorage.getItem(pendingLogout) === expected) localStorage.removeItem(pendingLogout);
}

/** A matching binding means the browser stopped before completing local logout. */
export function pendingEnrollmentLogout() {
  const value = localStorage.getItem(pendingLogout);
  if (!value) return;
  const result = v.safeParse(logoutScopeSchema, parseSavedJson(value));
  if (result.success && matchesEnrollment(result.output)) return result.output;
}

type EnrollmentIdentity = Pick<Enrollment, "workspaceId" | "deviceId" | "enrollmentId">;
function matchesEnrollment(expected: EnrollmentIdentity) {
  const value = localStorage.getItem(key);
  if (!value) return false;
  const saved = v.parse(
    v.object({ workspaceId: uuid, deviceId: uuid, enrollmentId: uuid }),
    parseSavedJson(value),
  );
  return (
    saved.workspaceId === expected.workspaceId &&
    saved.deviceId === expected.deviceId &&
    saved.enrollmentId === expected.enrollmentId
  );
}

/** Another tab may already have connected a different account. */
export function clearEnrollment(scope: EnrollmentIdentity) {
  if (!matchesEnrollment(scope)) return false;
  localStorage.removeItem(key);
  return true;
}
export function logoutPending() {
  try {
    return Boolean(apiOrigin && localStorage.getItem(pendingLogout));
  } catch {
    return false;
  }
}
// A pending logout written by the old numeric-generation build only needs its
// device session closed; it never enables database or queue compatibility.
const legacyLogoutScopeSchema = v.strictObject({
  ...scopeSchema.entries,
  generation: counter,
});

async function finishLogout() {
  const value = localStorage.getItem(pendingLogout);
  if (!value) return;
  const old = v.parse(
    v.union([logoutScopeSchema, scopeSchema, legacyLogoutScopeSchema, adoptionSchema]),
    parseSavedJson(value),
  );
  if ("adoptionId" in old && !sameBinding(old, adoption())) throw new Error("Different session");
  if ("lifetime" in old && matchesEnrollment(old)) throw new Error("Local logout incomplete");
  try {
    const current = (await devices()).find((device) => device.isCurrent);
    if (current && current.id === old.deviceId) await post("auth/logout");
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  if (localStorage.getItem(pendingLogout) === value) {
    if ("adoptionId" in old) localStorage.removeItem(adoptionKey);
    else clearEnrollment(old);
    localStorage.removeItem(pendingLogout);
  }
}
