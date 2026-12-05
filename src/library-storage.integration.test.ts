import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { episodeId, removeShowData, type Show } from "./catalog";
import {
  persistLibraryRemoval,
  readFeedHistory,
  readPlaylist,
  readShows,
  writeFeedHistory,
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
    positions: { [item.id]: 10 },
    played: [item.id],
  },
};
const history = [{ title: show.title, url: show.url }];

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
  writeFeedHistory(history);
}
function readLibrary() {
  return {
    shows: readShows(),
    playlist: readPlaylist(),
    playback: readPlayback(),
  };
}

describe("local library persistence", () => {
  it("round-trips the library with the current keys and keeps a separate feed history", () => {
    seed();
    expect(readLibrary()).toEqual(previous);
    const next = removeShowData(feed, previous);
    expect(persistLibraryRemoval(previous, next)).toBe(true);
    expect(readLibrary()).toEqual(next);
    expect(readFeedHistory()).toEqual(history);
    expect(writeFeedHistory([])).toBe(true);
    expect(readFeedHistory()).toEqual([]);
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
    expect(readFeedHistory()).toEqual(history);
  });
});
