import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../server/worker";
import { audioRelayRoute, relayRequest } from "./audio-relay-route";

const feed = "https://podcasts.example.com/feed.xml";
const audio = "https://audio.example.com/episode.mp3";

function request(source = feed, site = "same-origin") {
  const options = relayRequest({ feed: source, url: audio });
  return new Request(`https://player.example.com${audioRelayRoute}`, {
    ...options,
    headers: {
      ...options.headers,
      "cf-connecting-ip": "192.0.2.1",
      "sec-fetch-site": site,
    },
  });
}

function environment(ipAllowed = true, relayAllowed = true) {
  return {
    AUDIO_RATE_LIMIT: { limit: vi.fn(async () => ({ success: ipAllowed })) },
    RELAY_RATE_LIMIT: { limit: vi.fn(async () => ({ success: relayAllowed })) },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("public audio relay", () => {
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
