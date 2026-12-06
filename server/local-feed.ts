import { lookup } from "node:dns/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { get } from "node:https";
import { BlockList } from "node:net";
import type { Connect, Plugin } from "vite";
import {
  audioRelayHeader,
  feedRelayRoute,
  feedSourceHeader,
} from "../src/audio-relay-route.ts";
import { relayDestination } from "./relay-destination.ts";

const feedLimit = 4 * 1024 * 1024;
const requestLimit = 16 * 1024;
const blockedAddresses = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blockedAddresses.addSubnet(address, prefix);
}

const safeHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "sandbox; default-src 'none'",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
};

async function readBody(message: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of message.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("Body exceeded its size limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fetchFeed(url: URL, ownHost: string, signal: AbortSignal) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const addresses = await lookup(url.hostname, { family: 4, all: true });
    const publicAddress = addresses.find(
      ({ address }) => !blockedAddresses.check(address),
    );
    if (!publicAddress) throw new Error("No public IPv4 address.");
    // Connect to the validated address while retaining HTTPS hostname verification.
    const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
      get(
        url,
        {
          agent: false,
          family: 4,
          signal,
          lookup: (_hostname, _options, done) =>
            done(null, publicAddress.address, 4),
        },
        resolve,
      ).once("error", reject);
    });
    const status = upstream.statusCode ?? 0;
    const location = upstream.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      upstream.destroy();
      url = relayDestination(location, ownHost, url);
      continue;
    }
    if (
      status !== 200 ||
      Number(upstream.headers["content-length"]) > feedLimit
    ) {
      upstream.destroy();
      break;
    }
    try {
      return { body: await readBody(upstream, feedLimit), url };
    } finally {
      upstream.destroy();
    }
  }
  throw new Error("Could not retrieve the feed.");
}

async function relay(request: IncomingMessage, response: ServerResponse) {
  const host = request.headers.host ?? "";
  const site = request.headers["sec-fetch-site"];
  if (
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      request.socket.remoteAddress ?? "",
    ) ||
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) ||
    request.headers[audioRelayHeader] !== "1" ||
    (site && site !== "same-origin")
  ) {
    response.writeHead(403, safeHeaders).end();
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405, { ...safeHeaders, allow: "POST" }).end();
    return;
  }
  if (
    request.headers["content-type"] !== "application/json" ||
    request.headers["content-encoding"]
  ) {
    response.writeHead(415, safeHeaders).end();
    return;
  }
  const ownHost = new URL(`http://${host}`).hostname;
  let feed: URL;
  try {
    if (Number(request.headers["content-length"]) > requestLimit)
      throw new Error("Request too large.");
    const input: unknown = JSON.parse(
      (await readBody(request, requestLimit)).toString("utf8"),
    );
    if (
      !input ||
      typeof input !== "object" ||
      !("feed" in input) ||
      typeof input.feed !== "string"
    )
      throw new Error("A feed URL is required.");
    feed = relayDestination(input.feed, ownHost);
  } catch {
    response.writeHead(400, safeHeaders).end();
    return;
  }
  const abort = new AbortController();
  response.once("close", () => abort.abort());
  try {
    const { body, url } = await fetchFeed(
      feed,
      ownHost,
      AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
    );
    response
      .writeHead(200, {
        ...safeHeaders,
        "content-type": "application/octet-stream",
        [feedSourceHeader]: url.href,
      })
      .end(body);
  } catch {
    if (!response.destroyed) response.writeHead(502, safeHeaders).end();
  }
}

function attachRelay(server: { middlewares: Connect.Server }) {
  server.middlewares.use((request, response, next) => {
    if (request.url !== feedRelayRoute) return next();
    void relay(request, response);
  });
}

export function localFeedRelay(): Plugin {
  return {
    name: "local-podcast-feed",
    configureServer: attachRelay,
    configurePreviewServer: attachRelay,
  };
}
