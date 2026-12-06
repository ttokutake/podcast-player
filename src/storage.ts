export type EpisodePlayback = { position: number; played: boolean };

export type PlaybackState = {
  episodeId: string;
  episodes: Record<string, EpisodePlayback>;
};

export const defaultPlayback: PlaybackState = { episodeId: "", episodes: {} };

const storageKey = "podcast-player:v1";
const volumeKey = "podcast-player:volume:v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validPosition(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function migrateEpisodes(
  data: Record<string, unknown>,
  episodes: Map<string, EpisodePlayback>,
) {
  if (isRecord(data.positions)) {
    for (const [id, value] of Object.entries(data.positions)) {
      const position = validPosition(value);
      if (position) episodes.set(id, { position, played: false });
    }
  }
  if (Array.isArray(data.played)) {
    for (const id of data.played) {
      if (typeof id === "string")
        episodes.set(id, { position: 0, played: true });
    }
  }
}

function decodePlayback(raw: string | null) {
  try {
    const data: unknown = JSON.parse(raw ?? "null");
    if (!isRecord(data)) return { state: defaultPlayback, legacy: false };
    const episodeId = typeof data.episodeId === "string" ? data.episodeId : "";
    const episodes = new Map<string, EpisodePlayback>();
    const legacy =
      !Object.hasOwn(data, "episodes") &&
      (Object.hasOwn(data, "positions") || Object.hasOwn(data, "played"));
    if (legacy) migrateEpisodes(data, episodes);
    if (isRecord(data.episodes)) {
      for (const [id, entry] of Object.entries(data.episodes)) {
        if (!isRecord(entry)) continue;
        const played = entry.played === true;
        const position = played ? 0 : validPosition(entry.position);
        if (played || position) episodes.set(id, { position, played });
      }
    }
    return {
      state: { episodeId, episodes: Object.fromEntries(episodes) },
      legacy,
    };
  } catch {
    return { state: defaultPlayback, legacy: false };
  }
}

export function parsePlayback(raw: string | null): PlaybackState {
  return decodePlayback(raw).state;
}

export function readPlayback(): PlaybackState {
  try {
    const { state, legacy } = decodePlayback(localStorage.getItem(storageKey));
    // A failed write leaves the original entry available for the next launch.
    if (legacy) writePlayback(state);
    return state;
  } catch {
    return defaultPlayback;
  }
}

export function writePlayback(state: PlaybackState) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function readVolume(): number {
  try {
    const volume: unknown = JSON.parse(
      localStorage.getItem(volumeKey) ?? "null",
    );
    if (typeof volume === "number" && volume >= 0 && volume <= 1) return volume;
  } catch {
    // Use the default when storage is unavailable or the saved value is invalid.
  }
  return 1;
}

export function writeVolume(volume: number) {
  try {
    localStorage.setItem(volumeKey, JSON.stringify(volume));
  } catch {
    // Volume can still be adjusted for the current session.
  }
}
