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
    vi.stubGlobal("location", { hostname: "player.example.com" });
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
    await expect(loadShow(current.url)).resolves.toMatchObject({
      url: finalUrl,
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

  it("reports an upstream HTTP error before attempting XML parsing", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await expect(loadShow(current.url)).rejects.toThrow("HTTP 404");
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
    expect(fetchShow.mock.calls).toEqual([[current.url], [stale.url]]);
  });
});
