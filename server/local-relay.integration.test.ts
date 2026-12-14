import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { createServer, type ViteDevServer } from "vite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  audioRelayRoute,
  feedRelayRoute,
  feedSourceHeader,
  relayRequest,
} from "../src/audio-relay-route";
import { localRelay } from "./local-relay";
import { fetchPublic } from "./local-upstream";

vi.mock("./managed-feed", async (original) => ({
  ...(await original<typeof import("./managed-feed")>()),
  fetchManagedFeed: vi.fn(),
}));
vi.mock("./local-upstream", () => ({ fetchPublic: vi.fn() }));
const upstream = vi.mocked(fetchPublic);
const feed = "https://podcast.example.org/show.rss";
const redirectedFeed = "https://cdn.example.org/series/rss.xml";
const track = "https://cdn.example.org/series/audio.mp3?a=1&b=2&c=3";
const relativeEnclosure = "audio.mp3?a=1&amp;b=2&amp;c=3";
const sampleBytes = Buffer.from([1, 23, 42, 99]);

let server: ViteDevServer;
let origin: string;

function publicResponse(
  url: string,
  body: Buffer | string,
  headers: Record<string, string> = {},
) {
  const response = Object.assign(
    Readable.from([typeof body === "string" ? Buffer.from(body) : body]),
    { headers, statusCode: 200 },
  ) as unknown as IncomingMessage;
  return { response, url: new URL(url) };
}

function feedBody(enclosure: string, type = "audio/mpeg") {
  return `<rss><channel><title>Research & Development</title><item><enclosure url="${enclosure}" type="${type}"/></item></channel></rss>`;
}

function audioRequest(url = track, headers: Record<string, string> = {}) {
  const request = relayRequest({ feed, url });
  return fetch(origin + audioRelayRoute, {
    ...request,
    headers: { ...request.headers, ...headers },
  });
}

beforeAll(async () => {
  vi.stubEnv("PODCAST_PROXY_FEEDS", undefined);
  server = await createServer({
    configFile: false,
    plugins: [localRelay()],
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  vi.unstubAllEnvs();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Relay test server has no HTTP address.");
  origin = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  upstream.mockReset();
});
afterAll(async () => server?.close());

describe("local podcast relay", () => {
  it("rejects untrusted browser requests, methods and URLs before fetching", async () => {
    const { headers } = relayRequest({ feed, url: track });
    const responses = await Promise.all([
      fetch(origin + audioRelayRoute),
      audioRequest(track, { "sec-fetch-site": "cross-site" }),
      fetch(origin + audioRelayRoute, { headers }),
      audioRequest("https://example.invalid/private.mp3"),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([403, 403, 405, 400]);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("serves the feed with its final URL", async () => {
    const xml = feedBody(relativeEnclosure);
    upstream.mockResolvedValueOnce(publicResponse(redirectedFeed, xml));
    const response = await fetch(
      origin + feedRelayRoute,
      relayRequest({ feed }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get(feedSourceHeader)).toBe(redirectedFeed);
    expect(await response.text()).toBe(xml);
  });

  it("streams listed audio and resolves relative enclosures against the final feed URL", async () => {
    upstream
      .mockResolvedValueOnce(
        publicResponse(redirectedFeed, feedBody(relativeEnclosure)),
      )
      .mockResolvedValueOnce(
        publicResponse(track, sampleBytes, {
          "content-type": "application/octet-stream",
          "content-length": String(sampleBytes.length),
        }),
      );
    const response = await audioRequest();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cross-origin-resource-policy")).toBe(
      "same-origin",
    );
    expect(Buffer.from(await response.arrayBuffer())).toEqual(sampleBytes);
    expect(upstream.mock.calls.map(([url]) => url.href)).toEqual([feed, track]);
  });

  it("streams listed audio from an RSS feed larger than 4 MiB", async () => {
    const xml = feedBody(relativeEnclosure) + " ".repeat(5 * 1024 * 1024);
    upstream
      .mockResolvedValueOnce(
        publicResponse(redirectedFeed, xml, {
          "content-length": String(Buffer.byteLength(xml)),
        }),
      )
      .mockResolvedValueOnce(
        publicResponse(track, sampleBytes, {
          "content-type": "audio/mpeg",
        }),
      );
    const response = await audioRequest();
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(sampleBytes);
  });

  it.each([
    feedBody("other.mp3"),
    feedBody(track.replaceAll("&", "&amp;"), "video/mp4"),
  ])(
    "does not fetch an audio URL that is not listed as an audio enclosure",
    async (xml) => {
      upstream.mockResolvedValueOnce(publicResponse(redirectedFeed, xml));
      expect((await audioRequest()).status).toBe(422);
      expect(upstream).toHaveBeenCalledOnce();
    },
  );

  it("rejects partial ranges even on HTTP 200", async () => {
    upstream
      .mockResolvedValueOnce(
        publicResponse(redirectedFeed, feedBody(relativeEnclosure)),
      )
      .mockResolvedValueOnce(
        publicResponse(track, sampleBytes, {
          "content-type": "audio/mpeg",
          "content-range": "bytes 0-2/100",
        }),
      );
    expect((await audioRequest()).status).toBe(502);
  });

  it("rejects audio beyond the transfer size limit", async () => {
    upstream
      .mockResolvedValueOnce(
        publicResponse(redirectedFeed, feedBody(relativeEnclosure)),
      )
      .mockResolvedValueOnce(
        publicResponse(track, sampleBytes, {
          "content-type": "audio/mpeg",
          "content-length": String(512 * 1024 * 1024 + 1),
        }),
      );
    expect((await audioRequest()).status).toBe(413);
  });
});

describe("managed feed routing", () => {
  it("uses the opt-in only for the exact feed and never for audio", async () => {
    const managedFeed = "https://www.example.org/feed.xml?id=1";
    const other = "https://other.example.org/rss";
    const { fetchManagedFeed } = await import("./managed-feed");
    const managed = vi.mocked(fetchManagedFeed);
    managed.mockResolvedValue({
      body: Buffer.from("<rss/>"),
      url: new URL(managedFeed),
    });
    upstream.mockRejectedValue(new Error("direct path"));
    const send = (url: string, feed: string) =>
      fetch(url + feedRelayRoute, relayRequest({ feed }));
    expect((await send(origin, managedFeed)).status).toBe(502);
    vi.stubEnv("PODCAST_PROXY_FEEDS", [managedFeed, other].join("\n"));
    const dev = await createServer({
      configFile: false,
      plugins: [localRelay()],
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    try {
      await dev.listen();
      const address = dev.httpServer?.address();
      if (!address || typeof address === "string")
        throw new Error("missing server");
      const base = `http://127.0.0.1:${address.port}`;
      for (const variant of [
        `${managedFeed}#x`,
        `${managedFeed}?x`,
        managedFeed.replace("www", "sub"),
        managedFeed.replace("feed", "Feed"),
        managedFeed.replace("id=1", "id=2"),
        feed,
      ])
        expect((await send(base, variant)).status).toBe(502);
      expect(
        (
          await fetch(
            base + audioRelayRoute,
            relayRequest({ feed: managedFeed, url: track }),
          )
        ).status,
      ).toBe(502);
      expect(managed).not.toHaveBeenCalled();
      expect((await send(base, managedFeed)).status).toBe(200);
      expect((await send(base, other)).status).toBe(200);
      expect(managed.mock.calls.map(([url]) => url.href)).toEqual([
        managedFeed,
        other,
      ]);
    } finally {
      vi.unstubAllEnvs();
      await dev.close();
    }
  });
});
