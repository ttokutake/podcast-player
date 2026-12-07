import { audioRelayRoute, relayRequest } from "./audio-relay-route";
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
};
const retentionKey = "podcast-player:audio-retention:v1";
const retentionMs = 10 * 60 * 1000;

function cacheKey(id: string) {
  const url = new URL("__playlist-audio", document.baseURI);
  url.searchParams.set("episode", id);
  return url.href;
}

function readRetention(): Map<string, number> | undefined {
  try {
    const data: unknown = JSON.parse(
      localStorage.getItem(retentionKey) ?? "{}",
    );
    if (data && typeof data === "object") {
      return new Map(
        Object.entries(data).filter(([, value]) => Number.isFinite(value)),
      );
    }
  } catch {
    return undefined;
  }
  return new Map();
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
    if (response.status === 200) return response;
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

async function getAudio(episode: PlaylistEpisode, signal: AbortSignal) {
  const cache = await caches.open(cacheName);
  const key = cacheKey(episode.id);
  let response = await cache.match(key);
  if (!response) {
    await withDownloadConnection(signal, async (downloadSignal) => {
      const source = await fetchAudio(episode, downloadSignal);
      if (source.status !== 200) {
        await source.body?.cancel();
        throw new Error("A full audio response was unavailable.");
      }
      downloadSignal.throwIfAborted();
      await cache.put(key, source);
    });
    response = await cache.match(key);
  }
  if (!response) throw new Error("The saved audio was unavailable.");
  return response.blob();
}

export function createDownloadManager(
  onChange: (id: string, download?: Download) => void,
) {
  const jobs = new Map<string, Job>();
  const removals = new Map<string, Promise<void>>();
  let retained = readRetention() ?? new Map<string, number>();
  let initialSweep = true;
  let desired = new Set<string>();
  let registeredShows: Show[] | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sweep = Promise.resolve();

  function updateRetention(id: string, expiry?: number) {
    retained = readRetention() ?? retained;
    if (expiry !== undefined) retained.set(id, expiry);
    else if (!retained.delete(id)) return;
    try {
      localStorage.setItem(
        retentionKey,
        JSON.stringify(Object.fromEntries(retained)),
      );
    } catch {
      // The current page can still reuse the file.
    }
  }

  function scheduleSweep() {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const [id, expiry] of retained) {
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

  function prune(includeOrphans = false) {
    sweep = sweep.then(async () => {
      try {
        const cache = await caches.open(cacheName);
        for (const key of await cache.keys()) {
          const id = new URL(key.url).searchParams.get("episode");
          if (id === null || desired.has(id)) continue;
          retained = readRetention() ?? retained;
          const expiry = retained.get(id);
          if (
            hasShow(id) &&
            (expiry === undefined ? !includeOrphans : expiry > Date.now())
          )
            continue;
          await cache.delete(key);
          if (!desired.has(id)) updateRetention(id);
        }
      } catch {
        // Cache access can be unavailable. Retry when the playlist changes.
      }
      scheduleSweep();
    });
    return sweep;
  }

  return async function sync(playlist: PlaylistEpisode[], shows?: Show[]) {
    const pending = playlist.filter((episode) => !episode.downloadReleased);
    desired = new Set(pending.map(({ id }) => id));
    registeredShows = shows;
    const changes: Promise<void>[] = [];

    for (const [id, job] of jobs) {
      if (desired.has(id)) continue;
      job.controller.abort();
      jobs.delete(id);
      if (job.ready && hasShow(id))
        updateRetention(id, Date.now() + retentionMs);
      // Wait for an unfinished cache write before discarding its file.
      const removal = job.finished.then(async () => {
        try {
          const cache = await caches.open(cacheName);
          if (!job.ready || !hasShow(id)) {
            await cache.delete(cacheKey(id));
            updateRetention(id);
          }
        } catch {
          // The next startup sweep can retry the deletion.
        } finally {
          if (removals.get(id) === removal) removals.delete(id);
          onChange(id, undefined);
        }
      });
      removals.set(id, removal);
      changes.push(removal);
    }
    const ready = prune(initialSweep);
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
          retained = readRetention() ?? retained;
          const expiry = retained.get(id);
          if (expiry !== undefined && expiry <= Date.now()) {
            const cache = await caches.open(cacheName);
            await cache.delete(cacheKey(id));
          }
          updateRetention(id);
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
    await Promise.all(changes);
  };
}
