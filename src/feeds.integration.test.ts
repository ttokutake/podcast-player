import { afterEach, describe, expect, it, vi } from "vitest";
import {
  feedRelayRoute,
  feedSourceHeader,
  relayRequest,
} from "./audio-relay-route";
import type { Show } from "./catalog";
import { loadShow, refreshSubscriptions } from "./feeds";

const current: Show = {
  url: "https://feeds.example.test/current",
  title: "Current",
  episodes: [],
};
const stale: Show = {
  url: "https://feeds.example.test/stale",
  title: "Stale",
  episodes: [],
};

afterEach(() => vi.unstubAllGlobals());

describe("feed loading", () => {
  function stubPlayableFeed() {
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString() {
          const item = {
            querySelector: (selector: string) =>
              selector === ":scope > enclosure"
                ? {
                    getAttribute: (name: string) =>
                      name === "url" ? "episode.mp3" : null,
                  }
                : null,
            getElementsByTagNameNS: () => [],
          };
          const channel = {
            children: [],
            querySelector: () => null,
            querySelectorAll: () => [item],
          };
          return {
            querySelector: (selector: string) =>
              selector === "rss > channel" ? channel : null,
          };
        }
      },
    );
  }

  it("uses the feed relay after a blocked fetch and resolves enclosures against the final URL", async () => {
    const finalUrl = "https://publisher.example.com/podcast/feed.xml";
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response("<rss/>", {
          headers: { [feedSourceHeader]: finalUrl },
        }),
      );
    vi.stubGlobal("fetch", fetch);
    stubPlayableFeed();
    await expect(loadShow(current.url)).resolves.toMatchObject({
      url: finalUrl,
      feedMethod: "relay",
      episodes: [
        {
          id: JSON.stringify([
            finalUrl,
            "https://publisher.example.com/podcast/episode.mp3",
          ]),
          audioUrl: "https://publisher.example.com/podcast/episode.mp3",
        },
      ],
    });
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      feedRelayRoute,
      expect.objectContaining(relayRequest({ feed: current.url })),
    );
    fetch
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response("<rss/>", { headers: { [feedSourceHeader]: finalUrl } }),
      );
    await expect(refreshSubscriptions([current])).resolves.toMatchObject({
      shows: [
        {
          url: current.url,
          feedMethod: "relay",
          episodes: [
            {
              id: JSON.stringify([
                current.url,
                "https://publisher.example.com/podcast/episode.mp3",
              ]),
            },
          ],
        },
      ],
      failed: [],
    });
  });

  it("checks direct again after one outage before preferring the relay", async () => {
    stubPlayableFeed();
    const fetch = vi.fn().mockResolvedValueOnce(new Response("<rss/>"));
    vi.stubGlobal("fetch", fetch);
    const added = await loadShow(current.url);
    expect(added.feedMethod).toBe("direct");
    const blocked = () =>
      fetch
        .mockRejectedValueOnce(new TypeError("blocked"))
        .mockResolvedValueOnce(new Response("<rss/>"));
    blocked();
    const first = await refreshSubscriptions([added]);
    expect(first.failed).toEqual([]);
    expect(first.shows[0].feedMethod).toBeUndefined();
    blocked();
    const second = await refreshSubscriptions(first.shows);
    expect(second.shows[0].feedMethod).toBe("relay");
    fetch.mockResolvedValueOnce(new Response("<rss/>"));
    expect((await refreshSubscriptions(second.shows)).failed).toEqual([]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      current.url,
      current.url,
      feedRelayRoute,
      current.url,
      feedRelayRoute,
      feedRelayRoute,
    ]);
  });

  it("recovers a relay subscription via direct fetch only on validated success", async () => {
    stubPlayableFeed();
    const stored = { ...current, feedMethod: "relay" as const };
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(new Response("<rss/>"));
    vi.stubGlobal("fetch", fetch);
    expect(await refreshSubscriptions([stored])).toEqual({
      shows: [stored],
      failed: [stored],
    });
    const result = await refreshSubscriptions([stored]);
    expect(result.failed).toEqual([]);
    expect(result.shows[0].feedMethod).toBe("direct");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      feedRelayRoute,
      current.url,
      feedRelayRoute,
      current.url,
    ]);
  });

  it("keeps the saved method and episodes on HTTP errors", async () => {
    const shows: Show[] = [
      { ...current, feedMethod: "direct" },
      { ...stale, feedMethod: "relay" },
    ];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    expect(await refreshSubscriptions(shows)).toEqual({ shows, failed: shows });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      current.url,
      feedRelayRoute,
    ]);
  });

  it("reports an upstream HTTP error before attempting XML parsing", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await expect(loadShow(current.url)).rejects.toThrow("HTTP 404");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      current.url,
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
      }),
    );
  });

  it("reports a valid RSS channel without playable enclosures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("<rss><channel/></rss>")),
    );
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString() {
          const channel = { querySelectorAll: () => [] };
          return {
            querySelector: (selector: string) =>
              selector === "rss > channel" ? channel : null,
          };
        }
      },
    );
    await expect(loadShow(current.url)).rejects.toThrow("再生できる音声");
  });

  it("keeps the previous list for a failed show while replacing the successful one", async () => {
    const updated = { ...current, title: "Updated" };
    const fetchShow = vi
      .fn<typeof loadShow>()
      .mockResolvedValueOnce(updated)
      .mockRejectedValueOnce(new Error("offline"));
    await expect(
      refreshSubscriptions([current, stale], fetchShow),
    ).resolves.toEqual({
      shows: [updated, stale],
      failed: [stale],
    });
    expect(fetchShow.mock.calls).toEqual([
      [current.url, { keepSubscriptionUrl: true }],
      [stale.url, { keepSubscriptionUrl: true }],
    ]);
  });
});
