import {
  type Episode,
  type FeedHistoryEntry,
  type PlaylistEpisode,
  type Show,
  webUrl,
} from "./catalog";
import { type PlaybackState, writePlayback } from "./storage";

const key = "podcast-player:shows:v1";
const playlistKey = "podcast-player:playlist:v1";
const historyKey = "podcast-player:feed-history:v1";
const lastRefreshKey = "podcast-player:last-refresh:v1";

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

export function readShows(): Show[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (show) =>
        typeof show?.title === "string" &&
        typeof show.url === "string" &&
        webUrl(show.url) === show.url &&
        Array.isArray(show.episodes) &&
        show.episodes.every(
          (episode: Episode) =>
            typeof episode?.id === "string" &&
            typeof episode.title === "string" &&
            Number.isFinite(episode.publishedAt) &&
            webUrl(episode.audioUrl) === episode.audioUrl,
        ),
    );
  } catch {
    return [];
  }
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
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(playlistKey) ?? "[]",
    );
    if (!Array.isArray(stored)) return [];
    return stored.filter((item) => {
      try {
        return (
          typeof item?.id === "string" &&
          typeof item.title === "string" &&
          Number.isFinite(item.publishedAt) &&
          webUrl(item.audioUrl) === item.audioUrl
        );
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

export function writePlaylist(playlist: PlaylistEpisode[]) {
  try {
    localStorage.setItem(playlistKey, JSON.stringify(playlist));
    return true;
  } catch {
    return false;
  }
}

export function readFeedHistory(): FeedHistoryEntry[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
    return Array.isArray(data)
      ? data.filter(
          (entry) =>
            typeof entry?.title === "string" && typeof entry.url === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function writeFeedHistory(history: FeedHistoryEntry[]) {
  try {
    localStorage.setItem(historyKey, JSON.stringify(history));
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
