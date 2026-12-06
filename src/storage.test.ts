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
    expect(parsePlayback('{"played":["finished",123]}')).toEqual({
      ...defaultPlayback,
      episodes: { finished: { position: 0, played: true } },
    });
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
      episodes: {
        morning: { position: 4.2, played: false },
        evening: { position: 12, played: false },
      },
    });
  });

  it("migrates legacy playback once and retries after a failed write", () => {
    let raw = JSON.stringify({
      episodeId: "resuming",
      positions: { resuming: 12.5, finished: 90, invalid: -1 },
      played: ["finished", "archived", 42],
    });
    const original = raw;
    const setItem = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("Storage full");
      })
      .mockImplementation((_key: string, value: string) => {
        raw = value;
      });
    vi.stubGlobal("localStorage", { getItem: () => raw, setItem });
    const expected = {
      episodeId: "resuming",
      episodes: {
        resuming: { position: 12.5, played: false },
        finished: { position: 0, played: true },
        archived: { position: 0, played: true },
      },
    };

    expect(readPlayback()).toEqual(expected);
    expect(raw).toBe(original);
    expect(readPlayback()).toEqual(expected);
    expect(JSON.parse(raw)).toEqual(expected);
    expect(readPlayback()).toEqual(expected);
    expect(setItem).toHaveBeenCalledTimes(2);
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
