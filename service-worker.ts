declare const self: ServiceWorkerGlobalScope & {
  shell: { version: string; files: Record<string, string> };
};

// Vite がバージョンと各ファイルの整合性検証用ハッシュをこのスクリプトに埋め込む。
const prefix = "podcast-player:shell:";
const { version, files } = self.shell;
const cacheName = prefix + version;

async function install() {
  // addAll が失敗すると、この版のキャッシュが残る。次のインストールでは、
  // 整合性が取れない応答が HTTP キャッシュに残っていても、期限にかかわらず再取得する。
  const retry = await caches.has(cacheName);
  const cache = await caches.open(cacheName);
  // 別のビルドの応答は取得に成功しても拒否し、全ファイルがそろった場合だけ一括で保存する。
  const requests = Object.entries(files).map(
    ([path, integrity]) =>
      new Request(path, {
        integrity,
        cache: !retry && path.startsWith("/assets/") ? "default" : "reload",
        redirect: "error",
      }),
  );
  await cache.addAll(requests);
}

self.addEventListener("install", (event) => {
  event.waitUntil(install());
});

// 明示的な再読み込み時だけ有効化を要求する。他のタブは表示中の文書を維持する。
async function activateOnReload() {
  // インストール済みの版が長時間待機していた可能性がある。
  const cache = await caches.open(cacheName);
  const saved = new Set((await cache.keys()).map((request) => request.url));
  if (
    Object.keys(files).every((path) =>
      saved.has(new URL(path, self.location.href).href),
    )
  ) {
    await self.skipWaiting();
  }
}

self.addEventListener("message", (event) => {
  if (
    event.data === "activate-on-reload" &&
    event.source &&
    "type" in event.source &&
    event.source.type === "window"
  ) {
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
