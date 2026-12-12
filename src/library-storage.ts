import {
  type Episode,
  type PlaylistEpisode,
  type Show,
  webUrl,
} from "./catalog";
import { type PlaybackState, writePlayback } from "./storage";

const key = "podcast-player:shows:v1";
const playlistKey = "podcast-player:playlist:v1";
const lastRefreshKey = "podcast-player:last-refresh:v1";
const viewKey = "podcast-player:view:v1";

export type LibraryView = "shows" | "latest" | "playlist";

export function readLibraryView(): LibraryView | undefined {
  try {
    const value = localStorage.getItem(viewKey);
    if (value === "shows" || value === "latest" || value === "playlist")
      return value;
  } catch {
    // Fall back to the default view when storage is unavailable.
  }
}

export function writeLibraryView(view: LibraryView) {
  try {
    localStorage.setItem(viewKey, view);
  } catch {
    // The selected view still works for the current session.
  }
}

export function readLastRefresh() {
  try {
    const value = Number(localStorage.getItem(lastRefreshKey));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export function writeLastRefresh(value: number) {
  try {
    localStorage.setItem(lastRefreshKey, String(value));
  } catch {
    // The current session still retains the refresh time.
  }
}

function readStoredArray(storageKey: string): unknown[] | undefined {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(storageKey) ?? "[]",
    );
    return Array.isArray(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

function isStoredUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return webUrl(value) === value;
  } catch {
    return false;
  }
}

function isStoredEpisode(value: unknown): value is PlaylistEpisode {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Episode>;
  return (
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    Number.isFinite(item.publishedAt) &&
    isStoredUrl(item.audioUrl)
  );
}

function isStoredShow(value: unknown): value is Show {
  if (!value || typeof value !== "object") return false;
  const show = value as Partial<Show>;
  return (
    typeof show.title === "string" &&
    isStoredUrl(show.url) &&
    Array.isArray(show.episodes) &&
    show.episodes.every(isStoredEpisode)
  );
}

export function readShows(fallback: Show[] = []): Show[] {
  return readStoredArray(key)?.filter(isStoredShow) ?? fallback;
}

export function writeShows(shows: Show[]) {
  try {
    localStorage.setItem(key, JSON.stringify(shows));
    return true;
  } catch {
    return false;
  }
}

export function readPlaylist(): PlaylistEpisode[] {
  return (readStoredArray(playlistKey) ?? [])
    .filter(isStoredEpisode)
    .map((item) => ({
      ...item,
      downloadReleased: item.downloadReleased ?? true,
    }));
}

export function writePlaylist(playlist: PlaylistEpisode[]) {
  try {
    localStorage.setItem(playlistKey, JSON.stringify(playlist));
    return true;
  } catch {
    return false;
  }
}

type StoredLibrary = {
  shows: Show[];
  playlist: PlaylistEpisode[];
  playback: PlaybackState;
};

export function persistLibraryRemoval(
  previous: StoredLibrary,
  next: StoredLibrary,
) {
  const changes = [
    {
      save: () => writePlaylist(next.playlist),
      restore: () => writePlaylist(previous.playlist),
    },
    {
      save: () => writePlayback(next.playback),
      restore: () => writePlayback(previous.playback),
    },
    { save: () => writeShows(next.shows) },
  ];
  for (const [index, change] of changes.entries()) {
    if (!change.save()) {
      for (const applied of changes.slice(0, index).reverse())
        applied.restore?.();
      return false;
    }
  }
  return true;
}
