export type PlaybackState = {
  episodeId: string;
  positions: Record<string, number>;
  played: string[];
};

export const defaultPlayback: PlaybackState = {
  episodeId: "",
  positions: {},
  played: [],
};

const storageKey = "podcast-player:v1";
const volumeKey = "podcast-player:volume:v1";

export function parsePlayback(raw: string | null): PlaybackState {
  try {
    const data = JSON.parse(raw ?? "null");
    if (!data || typeof data !== "object") return defaultPlayback;
    const entries = Object.entries(data.positions ?? {}).filter(
      ([, value]) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    ) as [string, number][];
    return {
      episodeId:
        typeof data.episodeId === "string"
          ? data.episodeId
          : defaultPlayback.episodeId,
      positions: Object.fromEntries(entries),
      played: Array.isArray(data.played)
        ? data.played.filter((id: unknown) => typeof id === "string")
        : [],
    };
  } catch {
    return defaultPlayback;
  }
}

export function readPlayback(): PlaybackState {
  try {
    return parsePlayback(localStorage.getItem(storageKey));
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
