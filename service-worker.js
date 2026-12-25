// Vite embeds the version and integrity of each file in this script.
const prefix = "podcast-player:shell:";
const { version, files } = self.shell;
const cacheName = prefix + version;

async function install() {
  const cache = await caches.open(cacheName);
  // One atomic batch. Also reject a successful response from a different build.
  const requests = Object.entries(files).map(
    ([path, integrity]) =>
      new Request(path, { integrity, cache: "reload", redirect: "error" }),
  );
  await cache.addAll(requests);
}

self.addEventListener("install", (event) => {
  event.waitUntil(install());
});

// Only an explicit reload requests activation. Other tabs keep their document.
async function activateOnReload() {
  // An installed build may have been waiting for a long time.
  const cache = await caches.open(cacheName);
  const saved = new Set((await cache.keys()).map((request) => request.url));
  if (
    Object.keys(files).every((path) =>
      saved.has(new URL(path, self.location).href),
    )
  ) {
    await self.skipWaiting();
  }
}

self.addEventListener("message", (event) => {
  if (event.data === "activate-on-reload" && event.source?.type === "window") {
    event.waitUntil(activateOnReload());
  }
});

async function retireOldBuilds() {
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(retireOldBuilds());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const entry =
    request.mode === "navigate" &&
    (url.pathname === "/" || url.pathname === "/index.html");
  const asset =
    ["script", "style"].includes(request.destination) &&
    !url.search &&
    url.pathname.startsWith("/assets/") &&
    Object.hasOwn(files, url.pathname);
  if (!entry && !asset) return;

  event.respondWith(
    caches
      .match(entry ? "/" : url.pathname, { cacheName })
      .catch(() => undefined)
      .then((response) => response ?? fetch(request)),
  );
});
