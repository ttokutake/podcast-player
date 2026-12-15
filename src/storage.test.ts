import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultPlayback,
  parsePlayback,
  readPlayback,
  readVolume,
  writePlayback,
  writeVolume,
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

  it("stores playback and volume independently, including mute", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const state = {
      episodeId: "episode",
      episodes: { episode: { position: 12, played: false } },
    };
    expect(readVolume()).toBe(1);
    expect(writePlayback(state)).toBe(true);
    writeVolume(0);
    expect(readVolume()).toBe(0);
    expect(readPlayback()).toEqual(state);
    writeVolume(1.25);
    expect(readVolume()).toBe(1);
    writeVolume(-1);
    expect(readVolume()).toBe(1);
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
    expect(readVolume()).toBe(1);
    expect(writePlayback(defaultPlayback)).toBe(false);
    expect(() => writeVolume(0.25)).not.toThrow();
  });
});
