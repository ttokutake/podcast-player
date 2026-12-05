import { audioRelayRoute, relayRequest } from "./audio-relay-route";
import type { PlaylistEpisode } from "./catalog";
import {
  audioDownloadUrl,
  isLoopback,
  localAudioHeader,
} from "./local-audio-url";

const cacheName = "podcast-player:audio:v1";

export type Download = { status: "ready"; blob: Blob } | { status: "failed" };
type Job = { controller: AbortController; finished: Promise<void> };

function cacheKey(id: string) {
  const url = new URL("__playlist-audio", document.baseURI);
  url.searchParams.set("episode", id);
  return url.href;
}

async function removeOrphans(episodes: PlaylistEpisode[]) {
  try {
    const kept = new Set(episodes.map(({ id }) => cacheKey(id)));
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    await Promise.all(
      keys.filter((key) => !kept.has(key.url)).map((key) => cache.delete(key)),
    );
  } catch {
    // Download attempts report storage errors for their individual episodes.
  }
}

async function fetchAudio(episode: PlaylistEpisode, signal: AbortSignal) {
  const url = audioDownloadUrl(episode.audioUrl, location.hostname);
  const options = {
    signal,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  } as const;
  if (isLoopback(location.hostname)) {
    return fetch(url, {
      ...options,
      headers:
        url === episode.audioUrl ? undefined : { [localAudioHeader]: "1" },
    });
  }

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
    const source = await fetchAudio(episode, signal);
    if (source.status !== 200)
      throw new Error("A full audio response was unavailable.");
    await cache.put(key, source);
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
  let sweep: Promise<void> | undefined;

  return async function sync(playlist: PlaylistEpisode[]) {
    const pending = playlist.filter((episode) => !episode.downloadReleased);
    const desired = new Set(pending.map(({ id }) => id));
    sweep ??= removeOrphans(pending);
    const ready = sweep;
    const changes: Promise<void>[] = [];

    for (const [id, job] of jobs) {
      if (desired.has(id)) continue;
      job.controller.abort();
      jobs.delete(id);
      // A write already in progress must finish before deleting its cache entry.
      const removal = job.finished.then(async () => {
        try {
          const cache = await caches.open(cacheName);
          await cache.delete(cacheKey(id));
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
      const finished = (async () => {
        try {
          await ready;
          await removal;
          controller.signal.throwIfAborted();
          const blob = await getAudio(episode, controller.signal);
          storeResult({ status: "ready", blob });
        } catch {
          storeResult({ status: "failed" });
        }
      })();
      jobs.set(id, { controller, finished });
      changes.push(finished);
    }
    await Promise.all(changes);
  };
}
