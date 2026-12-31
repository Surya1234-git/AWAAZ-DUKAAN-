// Awaaz Dukaan service worker: lets the artisan's screens (/sell, /dashboard) open with no network, so the offline
// upload queue is usable from a cold start. Never touches /api/* (photos, proofs and orders always come fresh).
const VERSION = "v1";
const SHELL = `awaaz-shell-${VERSION}`;
const ASSETS = `awaaz-assets-${VERSION}`;
const PAGES = ["/sell", "/dashboard"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      const assets = await caches.open(ASSETS);
      for (const url of [...PAGES, "/"]) {
        try {
          const res = await fetch(url, { credentials: "same-origin" });
          if (!res.ok) continue;
          await shell.put(url, res.clone());
          // Pre-cache the hashed JS/CSS the page needs, otherwise the cached HTML would open blank offline.
          const html = await res.text();
          const files = new Set(html.match(/\/_next\/static\/[^"'\\)\s<>]+/g) || []);
          await Promise.all([...files].map((f) => assets.add(f).catch(() => {})));
        } catch {
          /* offline during install: the runtime cache below fills in on first visits */
        }
      }
      await assets.addAll(["/manifest.webmanifest", "/icons/icon-192.png"]).catch(() => {});
      self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (![SHELL, ASSETS].includes(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // Hashed build files never change: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(ASSETS).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }

  // Pages: network first (always fresh when online), cached copy when offline. Only the artisan screens are stored.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok && PAGES.includes(url.pathname)) (await caches.open(SHELL)).put(url.pathname, res.clone());
          return res;
        } catch {
          const hit = (await caches.match(url.pathname)) || (await caches.match("/sell"));
          return hit || new Response("Offline. आप ऑफ़लाइन हैं, इंटरनेट आने पर फिर खोलिए।", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
        }
      })(),
    );
  }
});
