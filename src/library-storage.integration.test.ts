import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { episodeId, removeShowData, type Show } from "./catalog";
import {
  clearOrphanSelection,
  persistLibraryRemoval,
  readLastRefresh,
  readLibraryView,
  readPlaylist,
  readShows,
  writeLastRefresh,
  writeLibraryView,
  writePlaylist,
  writeShows,
} from "./library-storage";
import { readPlayback, writePlayback } from "./storage";

const values = new Map<string, string>();
const write = vi.fn((key: string, value: string) => {
  values.set(key, value);
});
const feed = "https://feeds.example.test/show.xml";
const item = {
  id: episodeId(feed, "1"),
  title: "Episode",
  audioUrl: "https://audio.example.test/episode.mp3",
  publishedAt: 1,
  downloadReleased: false,
};
const show: Show = { title: "Show", url: feed, episodes: [item] };
const previous = {
  shows: [show],
  playlist: [item],
  playback: {
    episodeId: item.id,
    episodes: { [item.id]: { position: 0, played: true } },
  },
};

beforeEach(() => {
  values.clear();
  write.mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: write,
  });
});
afterEach(() => vi.unstubAllGlobals());

function seed() {
  writeShows(previous.shows);
  writePlaylist(previous.playlist);
  writePlayback(previous.playback);
}
function readLibrary() {
  return {
    shows: readShows(),
    playlist: readPlaylist(),
    playback: readPlayback(),
  };
}

describe("local library persistence", () => {
  it("keeps valid subscriptions when another stored feed or enclosure URL is invalid", () => {
    writeShows([
      { ...show, url: "broken RSS URL" },
      { ...show, episodes: [{ ...item, audioUrl: "broken audio URL" }] },
      show,
    ]);
    expect(readShows()).toEqual([show]);
  });

  it("ignores an invalid RSS method without dropping the show or rewriting history", () => {
    seed();
    const key = "podcast-player:shows:v1";
    const raw = JSON.stringify([{ ...show, feedMethod: "unexpected" }]);
    values.set(key, raw);
    expect(readLibrary()).toEqual(previous);
    expect(values.get(key)).toBe(raw);
    write.mockImplementationOnce(() => {
      throw new Error("storage full");
    });
    expect(writeShows([{ ...show, feedMethod: "relay" }])).toBe(false);
    expect(values.get(key)).toBe(raw);
    expect(readLibrary()).toEqual(previous);
  });

  it("reads older subscriptions without copying descriptions or changing history", () => {
    seed();
    const key = "podcast-player:shows:v1";
    const stored = JSON.stringify([
      { ...show, episodes: [{ ...item, description: "旧版の説明" }] },
    ]);
    values.set(key, stored);
    expect(readLibrary()).toEqual(previous);
    expect(values.get(key)).toBe(stored);
  });

  it("reads legacy playlist entries without scheduling their downloads again", () => {
    const legacy = {
      id: item.id,
      title: item.title,
      audioUrl: item.audioUrl,
      publishedAt: item.publishedAt,
    };
    writePlaylist([legacy, { ...item, audioUrl: "broken audio URL" }]);
    expect(readPlaylist()).toEqual([{ ...legacy, downloadReleased: true }]);
  });
  it("persists the last refresh time and treats invalid values as never refreshed", () => {
    expect(readLastRefresh()).toBe(0);
    const refreshedAt = Date.UTC(2026, 0, 20, 12);
    writeLastRefresh(refreshedAt);
    expect(readLastRefresh()).toBe(refreshedAt);
    values.set("podcast-player:last-refresh:v1", "invalid");
    expect(readLastRefresh()).toBe(0);
  });
  it("restores a known view and ignores absent or invalid saved views", () => {
    expect(readLibraryView()).toBeUndefined();
    writeLibraryView("playlist");
    expect(readLibraryView()).toBe("playlist");
    values.set("podcast-player:view:v1", "unknown");
    expect(readLibraryView()).toBeUndefined();
  });

  it("lets navigation continue when view storage is unavailable", () => {
    const unavailable = () => {
      throw new Error("Storage unavailable");
    };
    vi.stubGlobal("localStorage", {
      getItem: unavailable,
      setItem: unavailable,
    });
    expect(readLibraryView()).toBeUndefined();
    expect(() => writeLibraryView("latest")).not.toThrow();
  });
  it("round-trips the library", () => {
    seed();
    expect(readLibrary()).toEqual(previous);
    const next = removeShowData(feed, previous);
    expect(persistLibraryRemoval(previous, next)).toBe(true);
    expect(readLibrary()).toEqual(next);
  });

  it("restores playlist and playback if writing the show removal fails", () => {
    seed();
    write.mockImplementationOnce((key, value) => {
      values.set(key, value);
    });
    write.mockImplementationOnce((key, value) => {
      values.set(key, value);
    });
    write.mockImplementationOnce(() => {
      throw new Error("storage full");
    });
    expect(
      persistLibraryRemoval(previous, removeShowData(feed, previous)),
    ).toBe(false);
    expect(readLibrary()).toEqual(previous);
  });
});

describe("startup selection repair", () => {
  const playback = "podcast-player:v1";
  const queue = "podcast-player:playlist:v1";
  const feeds = "podcast-player:shows:v1";
  const saved = {
    episodeId: item.id,
    episodes: {
      [item.id]: { position: 13, played: true },
      other: { position: 29, played: false },
    },
    extra: "keep",
  };
  beforeEach(() => {
    values.set(playback, JSON.stringify(saved));
    writeShows([{ ...show, episodes: [] }]);
    writePlaylist([]);
    write.mockClear();
  });

  it("clears only the pointer, once", () => {
    clearOrphanSelection();
    clearOrphanSelection();
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.parse(values.get(playback) ?? "null")).toEqual({
      ...saved,
      episodeId: "",
    });
  });
  it.each([
    [feeds, JSON.stringify([show])],
    [queue, JSON.stringify([item])],
    [queue, "broken"],
    [feeds, "[{}]"],
    [playback, "{"],
    [playback, '{"episodeId":"old","episodes":{"old":null}}'],
    [playback, '{"episodeId":"old","episodes":[]}'],
  ])("skips existing targets or invalid snapshots in %s", (key, value) => {
    values.set(key, value);
    clearOrphanSelection();
    expect(write).not.toHaveBeenCalled();
  });
  it.each([feeds, queue, playback])("skips concurrent changes to %s", (key) => {
    let reads = 0;
    vi.stubGlobal("localStorage", {
      setItem: write,
      getItem: (name: string) => {
        if (name === key && ++reads === 2) return "changed";
        return values.get(name) ?? null;
      },
    });
    clearOrphanSelection();
    expect(write).not.toHaveBeenCalled();
  });
  it("leaves saved state intact if quota is exhausted", () => {
    write.mockImplementationOnce(() => {
      throw new Error("full");
    });
    clearOrphanSelection();
    expect(values.get(playback)).toBe(JSON.stringify(saved));
  });
});
