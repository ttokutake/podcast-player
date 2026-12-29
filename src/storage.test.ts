import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultPlayback,
  parsePlayback,
  readPlayback,
  writePlayback,
} from "./storage";

afterEach(() => vi.unstubAllGlobals());

describe("saved playback", () => {
  it("recovers from unreadable data", () => {
    expect(parsePlayback("broken")).toEqual(defaultPlayback);
    expect(parsePlayback(null)).toEqual(defaultPlayback);
    expect(parsePlayback("3")).toEqual(defaultPlayback);
  });

  it("preserves valid positions across episodes and discards invalid ones", () => {
    const state = parsePlayback(
      JSON.stringify({
        episodeId: "evening",
        speed: 1.5,
        episodes: {
          morning: { position: 4.2, played: false },
          evening: { position: 12, played: false },
          finished: { position: 99, played: true },
          broken: { position: -1, played: false },
        },
      }),
    );
    expect(state).toEqual({
      episodeId: "evening",
      episodes: {
        morning: { position: 4.2, played: false },
        evening: { position: 12, played: false },
        finished: { position: 99, played: true },
      },
    });
  });

  it("restores saved playback", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const state = {
      episodeId: "episode",
      episodes: { episode: { position: 12, played: false } },
    };
    expect(writePlayback(state)).toBe(true);
    expect(readPlayback()).toEqual(state);
  });

  it("falls back when the browser disallows access to storage", () => {
    const unavailable = () => {
      throw new Error("Storage unavailable");
    };
    vi.stubGlobal("localStorage", {
      getItem: unavailable,
      setItem: unavailable,
    });
    expect(readPlayback()).toEqual(defaultPlayback);
    expect(writePlayback(defaultPlayback)).toBe(false);
  });
});
