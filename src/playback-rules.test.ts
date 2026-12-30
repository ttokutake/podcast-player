import { describe, expect, it } from "vitest";
import type { PlaylistEpisode } from "./catalog";
import {
  clampPosition,
  formatTime,
  nextIndexAfterRemoval,
} from "./playback-rules";

const queue = ["a", "b", "c"].map(
  (id): PlaylistEpisode => ({
    id,
    title: id,
    audioUrl: `https://audio.example.test/${id}.mp3`,
    publishedAt: 0,
  }),
);

describe("playback rules", () => {
  it.each([
    [0, "0:00:00"],
    [14.9, "0:00:14"],
    [3599, "0:59:59"],
    [3610, "1:00:10"],
    [72000, "20:00:00"],
  ])("formats %s seconds as %s", (seconds, expected) => {
    expect(formatTime(seconds)).toBe(expected);
  });

  it.each([
    [-10, 24, 0],
    [10, 24, 10],
    [30, 24, 24],
    [10, Infinity, 0],
  ])("clamps %s seconds to duration %s", (position, duration, expected) =>
    expect(clampPosition(position, duration)).toBe(expected),
  );

  it("keeps the next episode when an earlier or current item is removed", () => {
    expect(nextIndexAfterRemoval(queue, [queue[0], queue[2]], 2)).toBe(1);
    expect(nextIndexAfterRemoval(queue, [queue[1], queue[2]], 2)).toBe(1);
  });

  it("preserves the cursor on appending, and leaves standalone playback alone", () => {
    expect(
      nextIndexAfterRemoval(queue, [...queue, { ...queue[0], id: "d" }], 3),
    ).toBe(3);
    expect(nextIndexAfterRemoval(queue, [], null)).toBeNull();
  });

  it("preserves the next episode through batch removal and a later append", () => {
    // A show can remove several episodes at once. Track IDs, not cursor offsets.
    const original = [...queue, { ...queue[0], id: "d" }];
    const ids = original.map(({ id }) => id);
    const appended = { ...queue[0], id: "e" };
    for (const [index, playing] of ids.entries()) {
      const others = ids.filter((id) => id !== playing);
      for (let mask = 0; mask < 2 ** others.length; mask++) {
        const removed = others.filter((_, i) => mask & (1 << i));
        const keep = (id: string) => !removed.includes(id);
        const remaining = original.filter(({ id }) => keep(id));
        const extended = [...remaining, appended];
        const first = ids.slice(index + 1).find(keep) ?? appended.id;
        const expected = extended.findIndex(({ id }) => id === first);
        const next = nextIndexAfterRemoval(original, remaining, index + 1);
        const trace = JSON.stringify({ playing, removed });
        expect(next, trace).toBe(expected);
        expect(nextIndexAfterRemoval(remaining, extended, next), trace).toBe(
          expected,
        );
      }
    }
  });
});
