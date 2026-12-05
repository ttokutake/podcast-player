import { createServer, type ViteDevServer } from "vite";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { localAudioRelay } from "../server/local-audio";
import { localAudioHeader, localAudioRoute } from "./local-audio-url";

const upstreamFetch = vi.fn<typeof fetch>();
const request = globalThis.fetch.bind(globalThis);
const mediaRoot = "https://d3ctxlq1ktw2nl.cloudfront.net/staging/2026-11-3/";
const mediaName = "44f9577e-804b-2d12-7a09-4b590535c87e";
const track = `${mediaRoot}${mediaName}.mp3`;
const enclosure = (target: string) =>
  `https://anchor.fm/s/10c0ff8b8/podcast/play/130558711/${encodeURIComponent(target)}`;
const appHeaders = { [localAudioHeader]: "1", "sec-fetch-site": "same-origin" };
const sampleBytes = new Uint8Array([1, 23, 42, 99]);

let server: ViteDevServer;
let origin: string;

function relayUrl(source: string) {
  return `${origin}${localAudioRoute}?${new URLSearchParams({ url: source })}`;
}

beforeAll(async () => {
  server = await createServer({
    configFile: false,
    plugins: [localAudioRelay()],
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Relay test server has no HTTP address.");
  origin = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  upstreamFetch.mockReset();
  vi.stubGlobal("fetch", upstreamFetch);
});

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => server?.close());

describe("local audio relay", () => {
  it("rejects untrusted browser requests, methods and URLs before contacting the upstream", async () => {
    const url = relayUrl(enclosure(track));
    const [missingHeader, crossSite, wrongMethod, invalidTarget] =
      await Promise.all([
        request(url),
        request(url, {
          headers: { ...appHeaders, "sec-fetch-site": "cross-site" },
        }),
        request(url, { method: "POST", headers: appHeaders }),
        request(relayUrl("https://example.invalid/private.mp3"), {
          headers: appHeaders,
        }),
      ]);
    expect([
      missingHeader.status,
      crossSite.status,
      wrongMethod.status,
      invalidTarget.status,
    ]).toEqual([403, 403, 405, 400]);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["mp3", "audio/mpeg"],
    ["m4a", "audio/mp4"],
  ])(
    "streams the allowed %s body with the corresponding audio type",
    async (extension, mimeType) => {
      const target = `${mediaRoot}${mediaName}.${extension}`;
      const input = enclosure(target);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(sampleBytes.subarray(0, 2));
          controller.enqueue(sampleBytes.subarray(2));
          controller.close();
        },
      });
      upstreamFetch
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location: target } }),
        )
        .mockResolvedValueOnce(
          new Response(body, {
            headers: {
              "content-type": "application/octet-stream",
              "content-length": String(sampleBytes.length),
            },
          }),
        );
      const response = await request(relayUrl(input), {
        headers: {
          ...appHeaders,
          authorization: "Bearer local-test",
          cookie: "session=local-test",
        },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(mimeType);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(sampleBytes);
      expect(upstreamFetch).toHaveBeenNthCalledWith(
        1,
        input,
        expect.objectContaining({ method: "HEAD", redirect: "manual" }),
      );
      expect(upstreamFetch).toHaveBeenNthCalledWith(
        2,
        new URL(target),
        expect.objectContaining({
          method: "GET",
          redirect: "error",
          headers: { "accept-encoding": "identity" },
        }),
      );
    },
  );

  it("does not follow a redirect to a different audio file", async () => {
    upstreamFetch.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: `${mediaRoot}01234.mp3` },
      }),
    );
    const response = await request(relayUrl(enclosure(track)), {
      headers: appHeaders,
    });
    expect(response.status).toBe(502);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a file that exceeds the local relay's size limit", async () => {
    upstreamFetch
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: track } }),
      )
      .mockResolvedValueOnce(
        new Response(sampleBytes, {
          headers: {
            "content-type": "audio/mpeg",
            "content-length": String(512 * 1024 * 1024 + 1),
          },
        }),
      );
    const response = await request(relayUrl(enclosure(track)), {
      headers: appHeaders,
    });
    expect(response.status).toBe(413);
  });
});
