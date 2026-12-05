import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audioRelayRoute, relayRequest } from "./audio-relay-route";
import { episodeId, type PlaylistEpisode } from "./catalog";
import { createDownloadManager, type Download } from "./download-manager";
import { localAudioHeader, localAudioRoute } from "./local-audio-url";

const origin = "http://127.0.0.1:4173";
const one: PlaylistEpisode = {
  id: "one",
  audioUrl: "https://audio.example.test/one.mp3",
  title: "One",
  publishedAt: 1,
};
const two: PlaylistEpisode = {
  ...one,
  id: "two",
  audioUrl: "https://audio.example.test/two.mp3",
};
const stored = new Map<string, Response>();
const statuses = new Map<string, Download>();
const fetchAudio = vi.fn<typeof fetch>();

function key(id: string) {
  return `${origin}/__playlist-audio?${new URLSearchParams({ episode: id })}`;
}

function audioResponse() {
  return new Response(new Uint8Array([1, 2, 3]), {
    headers: { "content-type": "audio/mpeg" },
  });
}

const cache = {
  match: async (request: string) => stored.get(request)?.clone(),
  keys: async () => [...stored.keys()].map((url) => new Request(url)),
  put: vi.fn(async (request: string, response: Response) => {
    const bytes = await response.arrayBuffer();
    stored.set(request, new Response(bytes, { headers: response.headers }));
  }),
  delete: async (request: string | Request) =>
    stored.delete(typeof request === "string" ? request : request.url),
};

function manager() {
  return createDownloadManager((id, status) => {
    if (status) statuses.set(id, status);
    else statuses.delete(id);
  });
}

beforeEach(() => {
  stored.clear();
  statuses.clear();
  fetchAudio.mockReset();
  cache.put.mockClear();
  vi.stubGlobal("document", { baseURI: `${origin}/` });
  vi.stubGlobal("location", { hostname: "127.0.0.1" });
  vi.stubGlobal("caches", { open: async () => cache });
  vi.stubGlobal("fetch", fetchAudio);
});
afterEach(() => vi.unstubAllGlobals());

describe("audio download and cache integration", () => {
  it("saves a full response and reopens it without the network", async () => {
    fetchAudio.mockResolvedValueOnce(audioResponse());
    await manager()([one]);
    expect(statuses.get(one.id)).toMatchObject({
      status: "ready",
      blob: { size: 3 },
    });
    expect(stored.has(key(one.id))).toBe(true);
    expect(fetchAudio).toHaveBeenCalledWith(
      one.audioUrl,
      expect.objectContaining({
        credentials: "omit",
        cache: "no-store",
      }),
    );
    fetchAudio.mockClear();
    statuses.clear();
    await manager()([one]);
    expect(statuses.get(one.id)?.status).toBe("ready");
    expect(fetchAudio).not.toHaveBeenCalled();
  });

  it.each([404, 206])(
    "reports an HTTP %s response as a failed download",
    async (status) => {
      fetchAudio.mockResolvedValueOnce(
        new Response("audio unavailable", { status }),
      );
      await manager()([one]);
      expect(statuses.get(one.id)).toEqual({ status: "failed" });
      expect(stored.size).toBe(0);
    },
  );

  it("removes completed and deleted entries while retaining another show's file", async () => {
    fetchAudio.mockImplementation(async () => audioResponse());
    const sync = manager();
    await sync([one, two]);
    await sync([{ ...one, downloadReleased: true }, two]);
    expect([...stored.keys()]).toEqual([key(two.id)]);
    expect(statuses.has(one.id)).toBe(false);
    await sync([{ ...one, downloadReleased: true }]);
    expect(stored.size).toBe(0);
    await manager()([{ ...one, downloadReleased: true }]);
    expect(fetchAudio).toHaveBeenCalledTimes(2);
  });

  it("prunes orphaned files and keeps entries still on the playlist", async () => {
    stored.set(key(one.id), audioResponse());
    stored.set(key(two.id), audioResponse());
    await manager()([one]);
    expect([...stored.keys()]).toEqual([key(one.id)]);
    expect(fetchAudio).not.toHaveBeenCalled();
  });

  it("reports a blocked network fetch without persisting audio", async () => {
    fetchAudio.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await manager()([one]);
    expect(statuses.get(one.id)).toEqual({ status: "failed" });
    expect(stored.size).toBe(0);
  });

  it("falls back to the same-origin relay when the direct download fails in production", async () => {
    vi.stubGlobal("location", { hostname: "podcast.example.org" });
    const feed = "https://podcast.example.org/feed.xml";
    const episode = { ...one, id: episodeId(feed, "one") };
    fetchAudio
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(audioResponse());
    await manager()([episode]);
    expect(fetchAudio).toHaveBeenNthCalledWith(
      2,
      audioRelayRoute,
      expect.objectContaining(relayRequest({ feed, url: one.audioUrl })),
    );
    expect(statuses.get(episode.id)?.status).toBe("ready");
  });

  it("aborts a download removed before the response, without saving or reporting failure", async () => {
    let signal: AbortSignal | null | undefined;
    fetchAudio.mockImplementation(async (_url, options) => {
      signal = options?.signal;
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal?.reason), {
          once: true,
        });
      });
    });
    const sync = manager();
    const adding = sync([one]);
    await vi.waitFor(() => expect(fetchAudio).toHaveBeenCalledOnce());
    await sync([]);
    await adding;
    expect(signal?.aborted).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
    expect(statuses.size).toBe(0);
  });

  it("waits for an in-flight cache write before deleting the file", async () => {
    let finishWrite = () => {};
    const gate = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    fetchAudio.mockResolvedValueOnce(audioResponse());
    cache.put.mockImplementationOnce(async (request, response) => {
      await gate;
      stored.set(request, response);
    });
    const sync = manager();
    const adding = sync([one]);
    try {
      await vi.waitFor(() => expect(cache.put).toHaveBeenCalledOnce());
      const removing = sync([]);
      finishWrite();
      await Promise.all([adding, removing]);
      expect(stored.size).toBe(0);
      expect(statuses.size).toBe(0);
    } finally {
      finishWrite();
    }
  });

  it("uses the same-origin relay and its request header for supported Anchor audio", async () => {
    const media =
      "https://d3ctxlq1ktw2nl.cloudfront.net/staging/2026-11-3/44f9577e-804b-2d12-7a09-4b590535c87e.mp3";
    const enclosure = `https://anchor.fm/s/10c0ff8b8/podcast/play/130558711/${encodeURIComponent(media)}`;
    fetchAudio.mockResolvedValueOnce(audioResponse());
    await manager()([{ ...one, audioUrl: enclosure }]);
    expect(fetchAudio).toHaveBeenCalledWith(
      `${localAudioRoute}?${new URLSearchParams({ url: enclosure })}`,
      expect.objectContaining({ headers: { [localAudioHeader]: "1" } }),
    );
  });
});
