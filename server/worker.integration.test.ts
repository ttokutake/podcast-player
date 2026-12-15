import { afterEach, describe, expect, it, vi } from "vitest";
import {
  audioRelayRoute,
  feedRelayRoute,
  feedSourceHeader,
  relayRequest,
} from "../src/audio-relay-route";
import worker from "./worker";

const feed = "https://podcasts.example.com/feed.xml";
const audio = "https://audio.example.com/episode.mp3";

function request(source = feed, site = "same-origin", route = audioRelayRoute) {
  const options = relayRequest({ feed: source, url: audio });
  return new Request(`https://player.example.com${route}`, {
    ...options,
    headers: {
      ...options.headers,
      "cf-connecting-ip": "192.0.2.1",
      "sec-fetch-site": site,
    },
  });
}

function stubRssRewriter(enclosures: Record<string, string>[] | null) {
  type ElementHandler = (element: {
    getAttribute: (name: string) => string | null;
  }) => void;

  vi.stubGlobal(
    "HTMLRewriter",
    class {
      private selector = "";
      private element?: ElementHandler;

      on(selector: string, handler: { element: ElementHandler }) {
        this.selector = selector;
        this.element = handler.element;
        return this;
      }

      transform(response: Response) {
        if (enclosures === null) return response;
        const elements = this.selector === "rss channel" ? [{}] : enclosures;
        for (const attrs of elements) {
          this.element?.({ getAttribute: (name) => attrs[name] ?? null });
        }
        return response;
      }
    },
  );
}

function environment(ipAllowed = true, relayAllowed = true) {
  return {
    AUDIO_RATE_LIMIT: { limit: vi.fn(async () => ({ success: ipAllowed })) },
    RELAY_RATE_LIMIT: { limit: vi.fn(async () => ({ success: relayAllowed })) },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("public audio relay", () => {
  it("streams a matching audio enclosure and ignores unusable entries", async () => {
    stubRssRewriter([
      {},
      { url: audio, type: "video/mp4" },
      { url: "ftp://example.com/episode.mp3" },
      { url: audio, type: "Audio/MPEG" },
      { url: "https://ignored.example.com/episode.mp3" },
    ]);
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(new Response("<rss/>"))
      .mockResolvedValueOnce(
        new Response("audio bytes", {
          headers: { "content-type": "audio/mpeg; charset=binary" },
        }),
      );
    vi.stubGlobal("fetch", upstream);
    const response = await worker.fetch(request(), environment());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(await response.text()).toBe("audio bytes");
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(upstream.mock.calls[1][0]).toEqual(new URL(audio));
  });

  it.each([
    [5, 200],
    [9, 502],
  ])("bounds RSS used to authorize audio (%i MiB)", async (size, status) => {
    stubRssRewriter([{ url: audio }]);
    const upstream = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(`<rss/>${" ".repeat(size * 1024 * 1024)}`),
      )
      .mockResolvedValueOnce(
        new Response("audio bytes", {
          headers: { "content-type": "audio/mpeg" },
        }),
      );
    vi.stubGlobal("fetch", upstream);

    const response = await worker.fetch(request(), environment());
    expect(response.status).toBe(status);
    expect(upstream).toHaveBeenCalledTimes(status === 200 ? 2 : 1);
    await response.body?.cancel();
  });

  it.each([
    [{ "content-type": "text/html" }, 502],
    [{ "content-type": "audio/mpeg", "content-range": "bytes 0-7/16" }, 502],
    [{ "content-type": "audio/mpeg", "content-length": "536870913" }, 413],
  ] as const)(
    "rejects an unusable audio response (%o)",
    async (headers, status) => {
      stubRssRewriter([{ url: audio }]);
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(new Response("<rss/>"))
          .mockResolvedValueOnce(new Response("unusable", { headers })),
      );
      expect((await worker.fetch(request(), environment())).status).toBe(
        status,
      );
    },
  );

  it("does not request audio when the feed has no matching enclosure", async () => {
    stubRssRewriter([{ url: "https://audio.example.com/other.mp3" }]);
    const upstream = vi.fn(async () => new Response("<rss/>"));
    vi.stubGlobal("fetch", upstream);
    expect((await worker.fetch(request(), environment())).status).toBe(422);
    expect(upstream).toHaveBeenCalledOnce();
  });
  it.each([
    "http://podcasts.example.com/feed.xml",
    "https://127.0.0.1/feed.xml",
    "https://metadata.internal/feed.xml",
    "https://player.example.com/feed.xml",
  ])("rejects disallowed feed URLs before requesting them", async (source) => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    expect((await worker.fetch(request(source), environment())).status).toBe(
      400,
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects cross-site requests and enforces the IP rate limit", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    expect(
      (await worker.fetch(request(feed, "cross-site"), environment())).status,
    ).toBe(403);
    const env = environment(false);
    expect((await worker.fetch(request(), env)).status).toBe(429);
    expect(env.AUDIO_RATE_LIMIT.limit).toHaveBeenCalledWith({
      key: "192.0.2.1",
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("validates each feed redirect before making another request", async () => {
    const upstream = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/feed.xml" },
        }),
    );
    vi.stubGlobal("fetch", upstream);
    expect((await worker.fetch(request(), environment())).status).toBe(502);
    expect(upstream).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledWith(new URL(feed), {
      redirect: "manual",
      signal: expect.any(AbortSignal),
    });
  });

  it("limits aggregate upstream requests even when the client is within its quota", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const env = environment(true, false);
    const response = await worker.fetch(request(), env);
    expect(response.status).toBe(429);
    expect(response.headers.get("cross-origin-resource-policy")).toBe(
      "same-origin",
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects an oversized body without reaching either upstream URL", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await worker.fetch(
      request(`https://podcasts.example.com/${"x".repeat(16384)}`),
      environment(),
    );
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("public RSS relay", () => {
  it("keeps RSS bytes and reports the final URL after a redirect", async () => {
    stubRssRewriter([]);
    const xml = "<rss><channel/></rss>";
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 301,
            headers: { location: "/real.xml" },
          }),
        )
        .mockResolvedValueOnce(new Response(xml)),
    );
    const response = await worker.fetch(
      request(feed, "same-origin", feedRelayRoute),
      environment(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get(feedSourceHeader)).toBe(
      new URL("/real.xml", feed).href,
    );
    expect(await response.text()).toBe(xml);
  });

  it("rejects a response without an RSS channel", async () => {
    stubRssRewriter(null);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html/>")),
    );
    const response = await worker.fetch(
      request(feed, "same-origin", feedRelayRoute),
      environment(),
    );
    expect(response.status).toBe(422);
  });
});

describe("streamed audio size", () => {
  async function relay(headers: Record<string, string>) {
    // Node has no Workers FixedLengthStream. Model its length contract.
    vi.stubGlobal(
      "FixedLengthStream",
      class extends TransformStream<Uint8Array, Uint8Array> {
        constructor(length: number) {
          let remaining = length;
          super({
            transform(chunk, controller) {
              remaining -= chunk.byteLength;
              if (remaining < 0) throw new Error("overflow");
              controller.enqueue(chunk);
            },
            flush() {
              if (remaining) throw new Error("underflow");
            },
          });
        }
      },
    );
    stubRssRewriter([{ url: audio, length: "12345" }]);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("<rss/>"))
        .mockResolvedValueOnce(
          new Response("abc", {
            headers: {
              "content-type": "audio/mpeg",
              "x-podcast-audio-bytes": "999",
              ...headers,
            },
          }),
        ),
    );
    return worker.fetch(request(), environment());
  }
  it.each(["2", "4"])(
    "errors the stream on a mismatch with %s bytes",
    async (length) => {
      const response = await relay({ "content-length": length });
      expect(response.status).toBe(200);
      expect(response.headers.get("x-podcast-audio-bytes")).toBe(length);
      await expect(response.text()).rejects.toThrow();
    },
  );
  it.each([
    [{ "content-length": "3" }, "3"],
    [{ "content-length": "4", "content-encoding": "gzip" }, null],
    [{ "content-length": "-2" }, null],
    [{}, null],
  ] as const)(
    "only reports an identity length for %o",
    async (headers, expected) => {
      const response = await relay(headers);
      expect(response.headers.get("x-podcast-audio-bytes")).toBe(expected);
      expect(await response.text()).toBe("abc");
    },
  );
});
