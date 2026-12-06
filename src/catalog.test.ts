import { describe, expect, it } from "vitest";
import {
  episodeId,
  findEpisode,
  movePlaylistEpisode,
  newestEpisodes,
  removeShowData,
  type Show,
  subscriptionUrl,
  suggestFeeds,
} from "./catalog";

function show(name: string, dates: number[] = []): Show {
  const url = `https://feeds.example.test/${name}.xml`;
  return {
    url,
    title: name,
    episodes: dates.map((date) => ({
      id: episodeId(url, String(date)),
      title: `${name} ${date}`,
      publishedAt: date,
      audioUrl: `https://audio.example.test/${name}-${date}.mp3`,
    })),
  };
}

describe("catalog rules", () => {
  it("finds an episode and its show after checking earlier subscriptions", () => {
    const target = show("Target", [2]);
    const [episode] = target.episodes;
    const shows = [show("Other", [2]), target];
    expect(findEpisode(shows, episode.id)).toEqual({ episode, show: target });
    expect(findEpisode(shows, "removed-id")).toBeUndefined();
  });

  it("moves an episode in both directions and leaves invalid moves untouched", () => {
    const playlist = show("Queue", [3, 2, 1]).episodes;
    const [first, second, third] = playlist;
    expect(movePlaylistEpisode(playlist, first.id, third.id)).toEqual([
      second,
      third,
      first,
    ]);
    expect(movePlaylistEpisode(playlist, third.id, first.id)).toEqual([
      third,
      first,
      second,
    ]);
    expect(movePlaylistEpisode(playlist, first.id, first.id)).toBe(playlist);
    expect(movePlaylistEpisode(playlist, "missing", first.id)).toBe(playlist);
    expect(movePlaylistEpisode(playlist, first.id, "missing")).toBe(playlist);
  });
  it("takes the latest four per show, hides played episodes, and orders the rest oldest first", () => {
    const first = show("First", [9, 7, 5, 3, 1]);
    const second = show("Second", [8, 4]);
    const latest = newestEpisodes(
      [first, second],
      [first.episodes[0].id],
      Date.UTC(2026, 0, 20),
    );
    expect(latest.map(({ episode }) => episode.title)).toEqual([
      "First 3",
      "Second 4",
      "First 5",
      "First 7",
      "Second 8",
    ]);
  });

  it("includes unplayed episodes through the seven-day boundary beyond the latest four", () => {
    const now = Date.UTC(2026, 0, 20, 12);
    const weekAgo = Date.UTC(2026, 0, 13, 12);
    const recent = show("Recent", [
      now,
      now - 1,
      now - 2,
      now - 3,
      weekAgo + 1,
      weekAgo,
      weekAgo - 1,
      0,
    ]);
    const old = show("Old", [9, 7]);
    const latest = newestEpisodes([recent, old], [recent.episodes[4].id], now);
    expect(latest.map(({ episode }) => episode.publishedAt)).toEqual([
      7,
      9,
      weekAgo,
      now - 3,
      now - 2,
      now - 1,
      now,
    ]);
  });

  it("normalizes a feed URL before checking for duplicate subscriptions", () => {
    const existing = show("First");
    expect(subscriptionUrl(` ${existing.url}#fragment `, [])).toBe(
      existing.url,
    );
    expect(() =>
      subscriptionUrl(`${existing.url}#fragment`, [existing]),
    ).toThrow("登録済み");
  });

  it.each([
    "not a URL",
    "ftp://example.test/feed",
    "https://user:secret@example.test/feed",
  ])("rejects an unsupported feed URL (%s)", (url) =>
    expect(() => subscriptionUrl(url, [])).toThrow("HTTPまたはHTTPS"),
  );

  it("suggests recent matching feeds by name or URL and hides registered feeds", () => {
    const current = show("Current Tonight");
    const past = show("Past Tonight");
    const history = [current, past];
    expect(suggestFeeds(history, [current], " TONIGHT ")).toEqual([past]);
    expect(suggestFeeds(history, [], "feeds.example")).toEqual(history);
    expect(suggestFeeds(history, [], past.url)).toEqual([]);
    expect(suggestFeeds(history, [], " ")).toEqual([]);
  });

  it("limits suggestions to the five most recent matches", () => {
    const history = Array.from({ length: 7 }, (_, index) =>
      show(`Match ${index}`),
    );
    expect(suggestFeeds(history, [], "match")).toEqual(history.slice(0, 5));
  });

  it("removes playback and queue data for a deleted show even after an episode leaves RSS", () => {
    const removed = show("Removed", [2]);
    const kept = show("Kept", [2]);
    const gone = {
      ...removed.episodes[0],
      id: episodeId(removed.url, "old-item"),
    };
    const [other] = kept.episodes;
    const previous = {
      shows: [removed, kept],
      playlist: [gone, other],
      playback: {
        episodeId: gone.id,
        positions: { [gone.id]: 23, [other.id]: 10 },
        played: [gone.id, other.id],
      },
    };
    expect(removeShowData(removed.url, previous)).toEqual({
      shows: [kept],
      playlist: [other],
      playback: {
        episodeId: "",
        positions: { [other.id]: 10 },
        played: [other.id],
      },
    });
    previous.playback.episodeId = other.id;
    expect(removeShowData(removed.url, previous).playback.episodeId).toBe(
      other.id,
    );
  });
});
