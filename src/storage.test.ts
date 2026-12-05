import { describe, expect, it } from "vitest";
import { clampPosition, defaultPlayback, parsePlayback } from "./storage";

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
      speed: 1.5,
      positions: { morning: 4.2, evening: 12 },
    });
  });

  it("clamps saved positions to the available duration", () => {
    expect(clampPosition(30, 24)).toBe(24);
  });
});
