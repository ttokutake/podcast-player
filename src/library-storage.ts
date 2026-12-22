import {
  type Episode,
  findEpisode,
  type PlaylistEpisode,
  type Show,
  webUrl,
} from "./catalog";
import { type PlaybackState, playbackKey, writePlayback } from "./storage";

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

// Only repair a selection at startup. A running player may still own a Blob
// or be waiting for a download when an RSS update drops an item.
export function clearOrphanSelection() {
  try {
    const raw = localStorage.getItem(playbackKey);
    if (!raw) return;
    const state = JSON.parse(raw);
    const id = state?.episodeId;
    if (
      typeof id !== "string" ||
      !id ||
      !state.episodes ||
      typeof state.episodes !== "object" ||
      Array.isArray(state.episodes) ||
      !Object.values(state.episodes).every(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          "position" in entry &&
          typeof entry.position === "number" &&
          Number.isFinite(entry.position) &&
          entry.position >= 0 &&
          "played" in entry &&
          typeof entry.played === "boolean",
      )
    )
      return;

    const feeds = localStorage.getItem(key);
    const queue = localStorage.getItem(playlistKey);
    const shows: unknown = JSON.parse(feeds ?? "[]");
    const playlist: unknown = JSON.parse(queue ?? "[]");
    // Filtered reads cannot distinguish missing episodes from malformed data.
    if (
      !Array.isArray(shows) ||
      !shows.every(isStoredShow) ||
      !Array.isArray(playlist) ||
      !playlist.every(isStoredEpisode) ||
      findEpisode(shows, id) ||
      playlist.some((item) => item.id === id)
    )
      return;

    // Preserve every history entry and skip a stale snapshot from another tab.
    state.episodeId = "";
    const next = JSON.stringify(state);
    if (
      localStorage.getItem(key) === feeds &&
      localStorage.getItem(playlistKey) === queue &&
      localStorage.getItem(playbackKey) === raw
    )
      localStorage.setItem(playbackKey, next);
  } catch {
    // Unreadable or unwritable storage must not prevent startup.
  }
}

export function readShows(fallback: Show[] = []): Show[] {
  return readStoredArray(key)?.filter(isStoredShow) ?? fallback;
}

function omitDescription(field: string, value: unknown) {
  return field === "description" ? undefined : value;
}

export function matchesStoredShow(original: Show, stored: Show) {
  // A quota fallback can leave the in-memory copy richer than the stored one.
  const serialized = JSON.stringify(stored);
  return (
    JSON.stringify(original) === serialized ||
    JSON.stringify(original, omitDescription) === serialized
  );
}

export function writeShows(shows: Show[]) {
  try {
    localStorage.setItem(key, JSON.stringify(shows));
    return true;
  } catch (error) {
    // Optional feed text must not prevent saving a subscription.
    if (!(error instanceof DOMException && error.name === "QuotaExceededError"))
      return false;
    try {
      localStorage.setItem(key, JSON.stringify(shows, omitDescription));
      return true;
    } catch {
      return false;
    }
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
