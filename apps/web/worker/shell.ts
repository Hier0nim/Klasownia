/** Vite embeds SHA-256 integrity values for the exact bytes in this build. */
declare const manifest: Record<string, string>;
declare const version: string;

const worker = self as unknown as ServiceWorkerGlobalScope;
const scope = worker.registration.scope;
const prefix = `klasownia-shell:${encodeURIComponent(scope)}:`;
const cacheName = prefix + version;
const files = new Map(
  Object.entries(manifest).map(([path, integrity]) => {
    const url = new URL(path, scope).href;
    return [
      url,
      new Request(url, {
        credentials: "omit",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        integrity,
      }),
    ];
  }),
);

/** addAll commits the entire release or nothing, including during a partial deploy. */
async function install() {
  const existing = await caches.has(cacheName);
  const cache = await caches.open(cacheName);
  try {
    await cache.addAll([...files.values()]);
  } catch (error) {
    if (!existing) await caches.delete(cacheName);
    throw error;
  }
}

/** Let the browser wait for open tabs to close before retiring their shell. */
async function retireOldShells() {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && name !== cacheName)
      .map((name) => caches.delete(name)),
  );
}

/** The server publishes HTML last and may roll back without replacing this worker. */
async function navigate(request: Request) {
  const response = await fetch(request, { cache: "no-store" }).catch(() => undefined);
  if (response?.ok || response?.type === "opaqueredirect") return response;
  return (await caches.match(scope, { cacheName })) ?? response ?? Response.error();
}

worker.addEventListener("install", (event) => event.waitUntil(install()));
worker.addEventListener("activate", (event) => event.waitUntil(retireOldShells()));
worker.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    request.headers.has("Authorization") ||
    request.headers.has("Range")
  )
    return;
  const url = new URL(request.url);
  url.hash = "";
  if (url.href === scope || url.href === new URL("index.html", scope).href) {
    if (request.mode === "navigate") event.respondWith(navigate(request));
    return;
  }
  if (!["script", "style", "font", "image"].includes(request.destination)) return;
  const asset = files.get(url.href);
  if (!asset) return;
  event.respondWith(caches.match(asset, { cacheName }).then((cached) => cached ?? fetch(asset)));
});
