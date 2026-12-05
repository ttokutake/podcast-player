export type PlaybackState = {
  episodeId: string;
  speed: number;
  positions: Record<string, number>;
};

export const defaultPlayback: PlaybackState = {
  episodeId: "morning",
  speed: 1,
  positions: {},
};

export const speeds = [0.75, 1, 1.25, 1.5, 2];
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
      speed: speeds.includes(data.speed) ? data.speed : defaultPlayback.speed,
      positions: Object.fromEntries(entries),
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
  } catch {
    // Playback remains usable when storage is unavailable.
  }
}

export function clampPosition(position: number, duration: number) {
  return Number.isFinite(duration)
    ? Math.min(Math.max(0, position), duration)
    : 0;
}
