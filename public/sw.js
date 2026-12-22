const CACHE_NAME = "expertsteam-shell-v3";
const PRECACHE_URLS = ["/offline.html", "/agent-mark.svg", "/logo.svg?v=20261222-1", "/favicon.svg?v=20261222-1", "/favicon.png?v=20261222-1", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("expertsteam-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "You have a new notification." };
  }
  const isCall = payload.kind === "call";
  const title = payload.title || (isCall ? "Incoming ExpertsTeam call" : "New ExpertsTeam message");
  const options = {
    body: payload.body || "You have a new notification.",
    icon: "/favicon.svg?v=20261222-1",
    badge: "/favicon.svg?v=20261222-1",
    tag: payload.tag || "expertsteam-notification",
    renotify: isCall,
    requireInteraction: isCall,
    vibrate: isCall ? [250, 100, 250, 100, 450] : [120, 70, 120],
    data: { url: typeof payload.url === "string" && payload.url.startsWith("/") ? payload.url : "/messages" },
  };
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appIsFocused = windows.some(
      (client) => client.visibilityState === "visible" && client.focused,
    );
    if (appIsFocused) return;
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/messages", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (
    ["/api/", "/auth/", "/storage/", "/apps/", "/staging/"].some((prefix) =>
      url.pathname.startsWith(prefix),
    )
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match("/offline.html")) || Response.error()),
    );
    return;
  }

  if (/\.(?:js|css|svg|png|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (response.ok && response.status === 200) {
          await cache.put(request, response.clone());
        }
        return response;
      })().catch(() => Response.error()),
    );
  }
});