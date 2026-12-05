import { describe, expect, it } from "vitest";
import { defaultPlayback, parsePlayback } from "./storage";

describe("saved playback", () => {
  it("recovers from unreadable data", () => {
    expect(parsePlayback("broken")).toEqual(defaultPlayback);
  });

  it("preserves valid positions across episodes and discards invalid ones", () => {
    const state = parsePlayback(
      JSON.stringify({
        episodeId: "evening",
        speed: 1.5,
        positions: { morning: 4.2, evening: 12, broken: -1 },
      }),
    );
    expect(state).toEqual({
      episodeId: "evening",
      positions: { morning: 4.2, evening: 12 },
      played: [],
    });
  });
});
