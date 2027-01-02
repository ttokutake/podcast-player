import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audioRelayRoute, relayRequest } from "./audio-relay-route";
import { episodeId, type PlaylistEpisode } from "./catalog";
import { createDownloadManager, type Download } from "./download-manager";

const retentionKey = "podcast-player:audio-retention:v1";
const origin = "http://127.0.0.1:4173";
const one: PlaylistEpisode = {
  id: "one",
  audioUrl: "https://audio.example.test/one.mp3",
  title: "One",
  publishedAt: 1,
  downloadReleased: false,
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
  vi.stubGlobal("caches", { open: async () => cache });
  vi.stubGlobal("fetch", fetchAudio);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

  it.each(["bytes 0-2/*", "bytes 0-2/3", "invalid"])(
    "keeps cached audio without evidence of truncation (%s)",
    async (range) => {
      const response = audioResponse();
      response.headers.set("content-range", range);
      stored.set(key(one.id), response);
      await manager()([one]);
      expect(fetchAudio).not.toHaveBeenCalled();
      expect(statuses.get(one.id)?.status).toBe("ready");
    },
  );

  it("replaces a partial cache entry only after a complete download", async () => {
    const partial = audioResponse();
    partial.headers.set("content-range", "bytes 0-2/9");
    stored.set(key(one.id), partial);
    fetchAudio.mockResolvedValueOnce(audioResponse());
    await manager()([one]);
    expect(fetchAudio).toHaveBeenCalledOnce();
    expect(stored.get(key(one.id))?.headers.has("content-range")).toBe(false);
    expect(statuses.get(one.id)?.status).toBe("ready");
  });

  it("falls back to a complete relay response after a partial direct 200", async () => {
    const episode = {
      ...one,
      id: episodeId("https://podcast.example.org/feed.xml", one.id),
    };
    const partial = audioResponse();
    partial.headers.set("content-range", "bytes 1-3/4");
    const full = audioResponse();
    full.headers.set("content-range", "bytes 0-2/3");
    fetchAudio.mockResolvedValueOnce(partial).mockResolvedValueOnce(full);
    await manager()([episode]);
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    expect(statuses.get(episode.id)?.status).toBe("ready");
    expect(stored.get(key(episode.id))?.headers.get("content-range")).toBe(
      "bytes 0-2/3",
    );
  });

  it.each([404, 206])(
    "reports an HTTP %s response as a failed download",
    async (status) => {
      const feed = "https://podcast.example.org/feed.xml";
      const episode = { ...one, id: episodeId(feed, one.id) };
      fetchAudio
        .mockResolvedValueOnce(
          new Response("direct audio unavailable", { status: 404 }),
        )
        .mockResolvedValueOnce(
          new Response("incomplete relay response", { status }),
        );
      await manager()([episode]);
      expect(fetchAudio).toHaveBeenNthCalledWith(
        2,
        audioRelayRoute,
        expect.objectContaining(relayRequest({ feed, url: one.audioUrl })),
      );
      expect(statuses.get(episode.id)).toEqual({ status: "failed" });
      expect(stored.size).toBe(0);
    },
  );

  it("reuses retained audio, then fetches again after its thirty-minute expiry", async () => {
    vi.useFakeTimers();
    let retention: string | null = null;
    vi.stubGlobal("localStorage", {
      getItem: () => retention,
      setItem: (_key: string, value: string) => {
        retention = value;
      },
    });
    fetchAudio.mockImplementation(async () => audioResponse());
    const sync = manager();
    await sync([one, two]);
    sync.markCompleted(one.id);
    await sync([two]);
    expect(stored.has(key(one.id))).toBe(true);
    expect(statuses.has(one.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(29 * 60 * 1000);
    const reopened = manager();
    await reopened([one, two]);
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    reopened.markCompleted(one.id);
    await reopened([two]);
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(stored.has(key(one.id))).toBe(true);
    await vi.advanceTimersByTimeAsync(29 * 60 * 1000);
    expect(stored.has(key(one.id))).toBe(false);
    expect(stored.has(key(two.id))).toBe(true);
    await reopened([one, two]);
    expect(fetchAudio).toHaveBeenCalledTimes(3);
  });

  it("clears only the re-added episode's persisted expiry", async () => {
    vi.useFakeTimers();
    fetchAudio.mockImplementation(async () => audioResponse());
    const sync = manager();
    await sync([one, two]);
    sync.markCompleted(one.id);
    sync.markCompleted(two.id);
    await sync([]);
    const deadlines = JSON.parse(localStorage.getItem(retentionKey) ?? "{}");
    expect(deadlines).toEqual({
      [one.id]: Date.now() + 1_800_000,
      [two.id]: Date.now() + 1_800_000,
    });
    await manager()([one]);
    expect(JSON.parse(localStorage.getItem(retentionKey) ?? "{}")).toEqual({
      [two.id]: deadlines[two.id],
    });
    expect(fetchAudio).toHaveBeenCalledTimes(2);
  });

  it("expires only released audio at thirty minutes and honors older deadlines", async () => {
    vi.useFakeTimers();
    const legacy = "previously-released";
    const deadline = Date.now() + 3_600_000;
    stored.set(key(legacy), audioResponse());
    localStorage.setItem(retentionKey, JSON.stringify({ [legacy]: deadline }));
    fetchAudio.mockImplementation(async () => audioResponse());
    const sync = manager();
    await sync([one, two]);
    sync.markCompleted(one.id);
    await sync([two]);
    await vi.advanceTimersByTimeAsync(1_799_999);
    expect(await sync.canReuse(one.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await sync.canReuse(one.id)).toBe(false);
    expect(stored.has(key(one.id))).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stored.has(key(two.id))).toBe(true);
    expect(await sync.canReuse(legacy)).toBe(true);
    expect(JSON.parse(localStorage.getItem(retentionKey) ?? "{}")).toEqual({
      [legacy]: deadline,
    });
    expect(fetchAudio).toHaveBeenCalledTimes(2);
  });

  it("prunes expired retained audio at startup without a previous timer", async () => {
    stored.set(key(one.id), audioResponse());
    stored.set(key(two.id), audioResponse());
    localStorage.setItem(
      retentionKey,
      JSON.stringify({
        [one.id]: Date.now() - 1,
        [two.id]: Date.now() + 3_600_000,
      }),
    );
    vi.useFakeTimers();
    await manager()([]);
    expect([...stored.keys()]).toEqual([key(two.id)]);
    expect(
      JSON.parse(localStorage.getItem(retentionKey) ?? "{}"),
    ).not.toHaveProperty(one.id);
    expect(fetchAudio).not.toHaveBeenCalled();
  });

  it("deletes retained audio immediately when its show is removed", async () => {
    vi.useFakeTimers();
    const url = "https://podcast.example.org/feed.xml";
    const episode = { ...one, id: episodeId(url, one.id) };
    const show = { url, title: "Show", episodes: [episode] };
    fetchAudio.mockResolvedValueOnce(audioResponse());
    const sync = manager();
    await sync([episode], [show]);
    sync.markCompleted(episode.id);
    await sync([], [show]);
    expect(stored.has(key(episode.id))).toBe(true);
    await sync([], []);
    expect(stored.has(key(episode.id))).toBe(false);
    expect(JSON.parse(localStorage.getItem(retentionKey) ?? "{}")).toEqual({});
  });

  it("retains and reuses audio when storage reads work but deadline writes fail", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
      getItem: () => "{}",
      setItem: () => {
        throw new Error("Quota exceeded");
      },
    });
    fetchAudio.mockResolvedValueOnce(audioResponse());
    const sync = manager();
    await sync([one]);
    sync.markCompleted(one.id);
    await sync([]);
    await vi.advanceTimersByTimeAsync(1_799_999);
    expect(stored.has(key(one.id))).toBe(true);
    await sync([one]);
    expect(statuses.get(one.id)?.status).toBe("ready");
    expect(fetchAudio).toHaveBeenCalledOnce();
    sync.markCompleted(one.id);
    await sync([]);
    await vi.advanceTimersByTimeAsync(1_800_000);
    expect(stored.has(key(one.id))).toBe(false);
  });

  it("blocks network downloads on cellular but can read an existing file", async () => {
    vi.stubGlobal("navigator", {
      connection: Object.assign(new EventTarget(), { type: "cellular" }),
    });
    stored.set(key(one.id), audioResponse());
    await manager()([one, two]);
    expect(statuses.get(one.id)?.status).toBe("ready");
    expect(statuses.get(two.id)?.status).toBe("failed");
    expect(fetchAudio).not.toHaveBeenCalled();
  });

  it("cancels a network transfer when switching to cellular", async () => {
    const connection = Object.assign(new EventTarget(), { type: "wifi" });
    vi.stubGlobal("navigator", { connection });
    fetchAudio.mockImplementationOnce(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(options.signal?.reason),
            { once: true },
          );
        }),
    );
    const downloading = manager()([one]);
    await vi.waitFor(() => expect(fetchAudio).toHaveBeenCalledOnce());
    connection.type = "cellular";
    connection.dispatchEvent(new Event("change"));
    await downloading;
    expect(statuses.get(one.id)?.status).toBe("failed");
    expect(stored.size).toBe(0);
  });

  it("取得指定がない回は自動取得せず、保存済み音声も起動時に消さない", async () => {
    stored.set(key(one.id), audioResponse());
    await manager()([
      { ...one, downloadReleased: undefined },
      { ...two, downloadReleased: true },
    ]);
    expect(stored.has(key(one.id))).toBe(true);
    expect(statuses.size).toBe(0);
    expect(fetchAudio).not.toHaveBeenCalled();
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

  it("falls back to the same-origin relay after a blocked fetch", async () => {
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

  it("discards a manual removal and downloads again on immediate re-add", async () => {
    fetchAudio
      .mockResolvedValueOnce(audioResponse())
      .mockResolvedValueOnce(new Response("replacement"));
    const sync = manager();
    await sync([one]);
    const removing = sync([]);
    expect(await sync.canReuse(one.id)).toBe(false);
    await Promise.all([removing, sync([one])]);
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    expect(await stored.get(key(one.id))?.clone().text()).toBe("replacement");
    await sync([]);
    expect(stored.size).toBe(0);
  });

  it.each([false, true])(
    "serializes removal after a pending write (re-add: %s)",
    async (readd) => {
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
        fetchAudio.mockResolvedValueOnce(new Response("replacement"));
        const replacement = readd ? sync([one]) : undefined;
        finishWrite();
        await Promise.all([adding, removing, replacement]);
        if (readd) {
          expect(await stored.get(key(one.id))?.clone().text()).toBe(
            "replacement",
          );
          expect(statuses.get(one.id)?.status).toBe("ready");
          return;
        }
        expect(stored.size).toBe(0);
        expect(statuses.size).toBe(0);
      } finally {
        finishWrite();
      }
    },
  );
});

describe("saved audio size", () => {
  it.each(["content-length", "x-podcast-audio-bytes"])(
    "replaces only a cache entry inconsistent with %s",
    async (header) => {
      const short = audioResponse();
      short.headers.set(header, "6");
      stored.set(key(one.id), short);
      const good = audioResponse();
      good.headers.set(header, "3");
      stored.set(key(two.id), good);
      fetchAudio.mockResolvedValueOnce(new Response("abcdef"));
      await manager()([one, two]);
      expect(fetchAudio).toHaveBeenCalledOnce();
      expect(statuses.get(one.id)).toMatchObject({ blob: { size: 6 } });
      expect(stored.get(key(two.id))).toBe(good);
    },
  );
  it.each(["gzip", "br", "cors", "invalid"])(
    "does not infer decoded length from %s",
    async (mode) => {
      const response = audioResponse();
      response.headers.set("content-length", mode === "invalid" ? "1e3" : "10");
      if (mode === "cors")
        Object.defineProperty(response, "type", { value: mode });
      else if (mode !== "invalid")
        response.headers.set("content-encoding", mode);
      fetchAudio.mockResolvedValueOnce(response);
      await manager()([one]);
      await manager()([one]);
      expect(statuses.get(one.id)?.status).toBe("ready");
      expect(fetchAudio).toHaveBeenCalledOnce();
    },
  );
  it("keeps the old file on a failed refresh and skips transfers on cellular", async () => {
    const old = audioResponse();
    stored.set(key(one.id), old);
    const sync = manager();
    await sync([one]);
    const short = audioResponse();
    short.headers.set("x-podcast-audio-bytes", "6");
    fetchAudio.mockResolvedValueOnce(short);
    await sync.redownload(one);
    expect(statuses.get(one.id)?.status).toBe("failed");
    expect(stored.get(key(one.id))).toBe(old);
    vi.stubGlobal("navigator", {
      connection: Object.assign(new EventTarget(), { type: "cellular" }),
    });
    await sync.redownload(one);
    expect(fetchAudio).toHaveBeenCalledOnce();
    expect(stored.get(key(one.id))).toBe(old);
  });
});

it("never commits a stream that fails after a 200 without a length", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
    },
    pull(controller) {
      controller.error(new Error("disconnected"));
    },
  });
  fetchAudio.mockResolvedValueOnce(new Response(stream));
  await manager()([one]);
  expect(statuses.get(one.id)?.status).toBe("failed");
  expect(cache.put).not.toHaveBeenCalled();
});
