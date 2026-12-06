import { lookup } from "node:dns/promises";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { get, type RequestOptions } from "node:https";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchPublic } from "../server/local-upstream";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:https", () => ({ get: vi.fn() }));
const dns = vi
  .mocked(lookup)
  .mockImplementation(
    async () => [{ address: "203.117.0.8", family: 4 }] as never,
  );
const https = vi.mocked(get);
const feed = new URL("https://feeds.example.org/feed.xml");

function upstream(statusCode: number, headers: Record<string, string> = {}) {
  return Object.assign(new PassThrough(), {
    statusCode,
    headers,
  }) as unknown as IncomingMessage;
}

beforeEach(() => {
  dns.mockClear();
  https.mockReset();
});

describe("local relay upstream transport", () => {
  it("checks DNS at every redirect and rejects a non-public destination before connecting", async () => {
    dns
      .mockResolvedValueOnce([{ address: "203.117.0.8", family: 4 }] as never)
      .mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }] as never);
    const redirect = upstream(302, {
      location: "https://cdn.example.org/feed.xml",
    });
    https.mockImplementationOnce((_url, _options, callback) => {
      callback?.(redirect);
      return new EventEmitter() as ClientRequest;
    });

    await expect(
      fetchPublic(feed, "localhost", new AbortController().signal),
    ).rejects.toThrow("No public IPv4 address.");
    expect(https).toHaveBeenCalledOnce();
    expect(dns).toHaveBeenCalledWith("cdn.example.org", {
      family: 4,
      all: true,
    });
    expect(redirect.destroyed).toBe(true);
  });

  it("connects using the validated IP while retaining the original HTTPS hostname", async () => {
    const ok = upstream(200);
    https.mockImplementationOnce((_url, _options, callback) => {
      callback?.(ok);
      return new EventEmitter() as ClientRequest;
    });
    const result = await fetchPublic(
      feed,
      "localhost",
      new AbortController().signal,
    );
    expect(result.response).toBe(ok);
    const [url, options] = https.mock.calls[0] as unknown as [
      URL,
      RequestOptions,
    ];
    expect(url.hostname).toBe("feeds.example.org");
    const callback = vi.fn();
    options.lookup?.("feeds.example.org", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "203.117.0.8", 4);
    ok.destroy();
  });
});
