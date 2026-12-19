// Service worker (v1.43): the installed app must update itself
// without an uninstall. Two rules make that happen:
//   1. Navigations / the HTML shell are NETWORK-FIRST, so a new
//      release's index.html (which points at new hashed assets)
//      is picked up on the next open; the cache is only the
//      offline fallback. (Before 1.41 this was cache-first, so
//      an installed app kept serving the old shell.)
//   2. The page registers this worker with updateViaCache:"none"
//      and reloads once when a new worker takes control
//      (src/main.tsx), so even an already-open app refreshes.
// Hashed static assets stay cache-first: their URLs change with
// every release, so a cached copy can never be stale.
// Cross-origin requests (Google sign-in, Google Drive) are never
// intercepted or cached - data always comes fresh from Drive.
const CACHE = "pea-shell-v44";
const SHELL = ["./", "./index.html", "./manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache:"reload" bypasses the HTTP cache so the shell we
      // precache is the new release, not a stale copy.
      .then((cache) =>
        cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" }))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// The page asks a waiting worker to take over immediately.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) {
    return; // never touch Google traffic
  }

  const isShell =
    event.request.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html") ||
    url.pathname.endsWith("/manifest.webmanifest");

  if (isShell) {
    // Network-first: fresh shell whenever we are online, cached
    // shell only when the network fails (offline viewing).
    event.respondWith(
      fetch(new Request(event.request, { cache: "reload" }))
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match("./index.html", { ignoreSearch: true })
            .then((hit) => hit ?? caches.match(event.request, { ignoreSearch: true })),
        ),
    );
    return;
  }

  // Hashed assets and icons: cache-first, refreshed in the
  // background. A new release references new hashed URLs, so
  // these can never shadow an update.
  event.respondWith(
    caches.match(event.request).then((hit) => {
      const network = fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => hit);
      return hit ?? network;
    }),
  );
});
