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
