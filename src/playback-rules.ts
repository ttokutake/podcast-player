import type { PlaylistEpisode } from "./catalog";

export function formatTime(seconds: number) {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = String(Math.floor(whole / 60) % 60).padStart(2, "0");
  return `${hours}:${minutes}:${String(whole % 60).padStart(2, "0")}`;
}

export function clampPosition(position: number, duration: number) {
  return Number.isFinite(duration)
    ? Math.min(Math.max(0, position), duration)
    : 0;
}

export function nextIndexAfterRemoval(
  previous: PlaylistEpisode[],
  next: PlaylistEpisode[],
  index: number | null,
) {
  if (index === null || next.length >= previous.length) return index;
  const retainedIds = new Set(next.map(({ id }) => id));
  return previous.slice(0, index).filter(({ id }) => retainedIds.has(id))
    .length;
}
