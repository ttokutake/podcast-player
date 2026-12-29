export type EpisodePlayback = { position: number; played: boolean };

export type PlaybackState = {
  episodeId: string;
  episodes: Record<string, EpisodePlayback>;
};

export const defaultPlayback: PlaybackState = { episodeId: "", episodes: {} };

export const playbackKey = "podcast-player:v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validPosition(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

export function parsePlayback(raw: string | null): PlaybackState {
  try {
    const data: unknown = JSON.parse(raw ?? "null");
    if (!isRecord(data)) return defaultPlayback;
    const episodeId = typeof data.episodeId === "string" ? data.episodeId : "";
    const episodes = new Map<string, EpisodePlayback>();
    if (isRecord(data.episodes)) {
      for (const [id, entry] of Object.entries(data.episodes)) {
        if (!isRecord(entry)) continue;
        const played = entry.played === true;
        const position = validPosition(entry.position);
        if (played || position) episodes.set(id, { position, played });
      }
    }
    return { episodeId, episodes: Object.fromEntries(episodes) };
  } catch {
    return defaultPlayback;
  }
}

export function readPlayback(): PlaybackState {
  try {
    return parsePlayback(localStorage.getItem(playbackKey));
  } catch {
    return defaultPlayback;
  }
}

export function writePlayback(state: PlaybackState) {
  try {
    localStorage.setItem(playbackKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
