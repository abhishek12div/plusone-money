// Service worker (v1.51): the installed app must update itself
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
// build.mjs stamps both lines below in dist/sw.js: the cache name
// from the release version, and the hashed JS/CSS asset list, so
// install precaches the WHOLE shell (HTML + bundle) before the new
// worker takes over. Without that, going offline right after an
// update could leave new HTML pointing at a bundle that was never
// cached, with the old cache already deleted (1.46 review).
const CACHE = "pea-shell-1.51.0";
const PRECACHE_ASSETS = ["./assets/index-9apntvpn.js","./assets/index-bban6z4p.css"];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", ...PRECACHE_ASSETS];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // cache:"reload" bypasses the HTTP cache so the shell we
      // precache is the new release, not a stale copy.
      .then((cache) =>
        cache.addAll(
          [...new Set(SHELL)].map((url) => new Request(url, { cache: "reload" })),
        ),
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
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.endsWith("/picker-config.json")
  ) {
    return; // never touch Google traffic or cache partner-join setup
  }

  const isHtml =
    event.request.mode === "navigate" ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith("/index.html");
  const isManifest = url.pathname.endsWith("/manifest.webmanifest");

  if (isHtml || isManifest) {
    // Network-first: fresh shell whenever we are online, cached
    // shell only when the network fails (offline viewing). The
    // manifest is cached under its OWN key - before 1.46 a manifest
    // fetch overwrote the cached index.html with JSON, so the next
    // offline open served the manifest as the page. A slow (not
    // dead) network must not hang the open either: if the network
    // has not answered in 3.5s and a cached shell exists, serve
    // that and let the network copy refresh the cache behind it.
    const cacheKey = isManifest ? "./manifest.webmanifest" : "./index.html";
    const network = fetch(new Request(event.request, { cache: "reload" })).then(
      (res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(cacheKey, copy));
        }
        return res;
      },
    );
    const cached = () =>
      caches
        .match(cacheKey, { ignoreSearch: true })
        .then((hit) => hit ?? caches.match(event.request, { ignoreSearch: true }));
    event.respondWith(
      Promise.race([
        network.catch(() => cached()),
        new Promise((resolve) =>
          setTimeout(() => resolve(cached().then((hit) => hit ?? network)), 3500),
        ),
      ]),
    );
    return;
  }

  // Hashed assets (/assets/…-[hash].js|css) are immutable: a hit
  // is final, no background refetch on every open. Icons keep
  // their URL across releases, so those stay stale-while-
  // revalidate. Neither can shadow an update: the HTML that
  // references them is network-first above.
  const immutable = url.pathname.includes("/assets/");
  event.respondWith(
    caches.match(event.request).then((hit) => {
      if (hit && immutable) return hit;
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
