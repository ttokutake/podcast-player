import {
  audioBytes,
  audioBytesHeader,
  audioRelayRoute,
  hasPartialAudioRange,
  identityBytes,
  relayRequest,
} from "./audio-relay-route";
import { createAudioRetention } from "./audio-retention";
import {
  episodeBelongsToShow,
  type PlaylistEpisode,
  type Show,
} from "./catalog";
import { withDownloadConnection } from "./download-network";

const cacheName = "podcast-player:audio:v1";

export type Download = { status: "ready"; blob: Blob } | { status: "failed" };
type Job = {
  controller: AbortController;
  finished: Promise<void>;
  ready: boolean;
  completed?: boolean;
};

function cacheKey(id: string) {
  const url = new URL("__playlist-audio", document.baseURI);
  url.searchParams.set("episode", id);
  return url.href;
}

function completeAudio(response: Response) {
  return (
    response.status === 200 &&
    !hasPartialAudioRange(response.headers.get("content-range"))
  );
}

async function fetchAudio(episode: PlaylistEpisode, signal: AbortSignal) {
  const url = episode.audioUrl;
  const options = {
    signal,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  } as const;
  try {
    const response = await fetch(url, options);
    if (completeAudio(response)) return response;
    await response.body?.cancel();
  } catch (error) {
    if (signal.aborted) throw error;
  }

  signal.throwIfAborted();
  const id: unknown = JSON.parse(episode.id);
  if (!Array.isArray(id) || typeof id[0] !== "string")
    throw new Error("The episode feed was unavailable.");
  const [feedUrl] = id;
  return fetch(audioRelayRoute, {
    ...options,
    ...relayRequest({ feed: feedUrl, url }),
  });
}

async function verifiedBlob(response?: Response) {
  if (!response || !completeAudio(response)) return;
  // CORS では Content-Length が公開されていても Content-Encoding が見えない場合がある。
  const expected =
    response.type === "cors"
      ? undefined
      : (audioBytes(response.headers.get(audioBytesHeader)) ??
        identityBytes(response.headers));
  const blob = await response.blob();
  if (blob.size && (expected === undefined || blob.size === expected))
    return blob;
}

async function readCached(cache: Cache, key: string) {
  const response = await cache.match(key);
  return verifiedBlob(response).catch(() => undefined);
}

async function getAudio(
  episode: PlaylistEpisode,
  signal: AbortSignal,
  refresh = false,
) {
  const cache = await caches.open(cacheName);
  const key = cacheKey(episode.id);
  if (!refresh) {
    const saved = await readCached(cache, key);
    if (saved) return saved;
  }
  return withDownloadConnection(signal, async (downloadSignal) => {
    const source = await fetchAudio(episode, downloadSignal);
    if (!completeAudio(source)) {
      await source.body?.cancel();
      throw new Error("A full audio response was unavailable.");
    }
    const blob = await verifiedBlob(source);
    if (!blob) throw new Error("Incomplete audio download.");
    downloadSignal.throwIfAborted();
    // 転送時の古いヘッダーを除き、デコード後のデータを一括で保存する。
    const range = source.headers.get("content-range");
    await cache.put(
      key,
      new Response(blob, {
        headers: {
          [audioBytesHeader]: String(blob.size),
          ...(range &&
            !source.headers.has("content-encoding") && {
              "content-range": range,
            }),
        },
      }),
    );
    return blob;
  });
}

export function createDownloadManager(
  onChange: (id: string, download?: Download) => void,
) {
  const jobs = new Map<string, Job>();
  const removals = new Map<string, Promise<void>>();
  const retention = createAudioRetention();
  let initialSweep = true;
  let desired = new Set<string>();
  let registeredShows: Show[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sweep = Promise.resolve();

  function scheduleSweep() {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const [id, expiry] of retention.read()) {
      if (!desired.has(id) && expiry > now) next = Math.min(next, expiry);
    }
    if (Number.isFinite(next))
      timer = setTimeout(() => void prune(), next - now);
  }

  function hasShow(id: string) {
    return (
      !registeredShows ||
      registeredShows.some(({ url }) => episodeBelongsToShow(id, url))
    );
  }

  function prune(initialPlaylist?: PlaylistEpisode[]) {
    sweep = sweep.then(async () => {
      try {
        const cache = await caches.open(cacheName);
        for (const key of await cache.keys()) {
          const id = new URL(key.url).searchParams.get("episode");
          if (id === null || desired.has(id)) continue;
          const expiry = retention.read().get(id);
          if (
            expiry === undefined &&
            initialPlaylist?.some((item) => item.id === id)
          )
            continue;
          if (
            hasShow(id) &&
            (expiry === undefined ? !initialPlaylist : expiry > Date.now())
          )
            continue;
          await cache.delete(key);
          if (!desired.has(id)) retention.forget(id);
        }
      } catch {
        // キャッシュにアクセスできない場合は、プレイリストの変更時に再試行する。
      }
      scheduleSweep();
    });
    return sweep;
  }

  async function sync(playlist: PlaylistEpisode[], shows?: Show[]) {
    const pending = playlist.filter(
      (episode) => episode.downloadReleased === false,
    );
    desired = new Set(pending.map(({ id }) => id));
    registeredShows = shows;
    const changes: Promise<void>[] = [];

    for (const [id, job] of jobs) {
      if (desired.has(id)) continue;
      job.controller.abort();
      jobs.delete(id);
      const retain = job.completed && job.ready && hasShow(id);
      if (retain) retention.retain(id);
      else retention.forget(id);
      // キャッシュへの書き込みが終わるのを待ってからファイルを破棄する。
      const removal = job.finished.then(async () => {
        try {
          const cache = await caches.open(cacheName);
          if (!retain || !hasShow(id)) {
            await cache.delete(cacheKey(id));
            retention.forget(id);
          }
        } catch {
          // 次回起動時の整理で削除を再試行できる。
        } finally {
          if (removals.get(id) === removal) removals.delete(id);
          onChange(id, undefined);
        }
      });
      removals.set(id, removal);
      changes.push(removal);
    }
    const ready = prune(initialSweep ? playlist : undefined);
    initialSweep = false;

    for (const episode of pending) {
      const { id } = episode;
      if (jobs.has(id)) continue;
      const controller = new AbortController();
      const removal = removals.get(id);
      const storeResult = (result: Download) => {
        if (!controller.signal.aborted) {
          onChange(id, result);
        }
      };
      const job: Job = {
        controller,
        finished: Promise.resolve(),
        ready: false,
      };
      job.finished = (async () => {
        try {
          await ready;
          await removal;
          controller.signal.throwIfAborted();
          const expiry = retention.read().get(id);
          if (expiry !== undefined && expiry <= Date.now()) {
            const cache = await caches.open(cacheName);
            await cache.delete(cacheKey(id));
          }
          retention.forget(id);
          const blob = await getAudio(episode, controller.signal);
          job.ready = !controller.signal.aborted;
          storeResult({ status: "ready", blob });
        } catch {
          storeResult({ status: "failed" });
        }
      })();
      jobs.set(id, job);
      changes.push(job.finished);
    }
    await Promise.all([ready, ...changes]);
  }

  async function canReuse(id: string) {
    try {
      const cache = await caches.open(cacheName);
      const blob = await readCached(cache, cacheKey(id));
      const expiry = retention.read().get(id);
      return Boolean(blob) && expiry !== undefined && expiry > Date.now();
    } catch {
      return false;
    }
  }

  function redownload(episode: PlaylistEpisode) {
    const { id } = episode;
    const job = jobs.get(id);
    if (!job || !desired.has(id)) return;
    const signal = job.controller.signal;
    onChange(id, undefined);
    job.finished = job.finished.then(async () => {
      if (signal.aborted) return;
      try {
        const blob = await getAudio(episode, signal, true);
        if (!signal.aborted) {
          job.ready = true;
          onChange(id, { status: "ready", blob });
        }
      } catch {
        if (!signal.aborted) onChange(id, { status: "failed" });
      }
    });
    return job.finished;
  }

  function markCompleted(id: string) {
    const job = jobs.get(id);
    if (job?.ready) job.completed = true;
  }

  return Object.assign(sync, { canReuse, redownload, markCompleted });
}
