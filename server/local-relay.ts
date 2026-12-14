import type { IncomingMessage, ServerResponse } from "node:http";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Connect, Plugin } from "vite";
import {
  audioRelayHeader,
  audioRelayRoute,
  feedRelayRoute,
  feedSourceHeader,
  hasPartialAudioRange,
} from "../src/audio-relay-route.ts";
import { feedListsAudio } from "./local-rss.ts";
import { fetchPublic } from "./local-upstream.ts";
import { fetchManagedFeed, managedFeeds } from "./managed-feed.ts";
import { relayDestination } from "./relay-destination.ts";
import {
  audioLimit,
  feedLimit,
  relayResponseHeaders,
  requestLimit,
} from "./relay-policy.ts";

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

function uncompressed(response: IncomingMessage) {
  const encoding = response.headers["content-encoding"];
  return !encoding || encoding.toLowerCase() === "identity";
}

async function loadFeed(feed: URL, ownHost: string, signal: AbortSignal) {
  const { response, url } = await fetchPublic(feed, ownHost, signal);
  try {
    if (
      response.statusCode !== 200 ||
      !uncompressed(response) ||
      Number(response.headers["content-length"]) > feedLimit
    ) {
      throw new Error("Could not retrieve the feed.");
    }
    return { body: await readBody(response, feedLimit), url };
  } finally {
    response.destroy();
  }
}

async function streamAudio(
  audio: URL,
  ownHost: string,
  response: ServerResponse,
  signal: AbortSignal,
) {
  const { response: media, url } = await fetchPublic(audio, ownHost, signal);
  try {
    const type = media.headers["content-type"]
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    const length = media.headers["content-length"];
    if (
      media.statusCode !== 200 ||
      hasPartialAudioRange(media.headers["content-range"]) ||
      !uncompressed(media) ||
      (!type?.startsWith("audio/") && type !== "application/octet-stream")
    ) {
      response.writeHead(502, relayResponseHeaders).end();
      return;
    }
    if (Number(length) > audioLimit) {
      response.writeHead(413, relayResponseHeaders).end();
      return;
    }

    let bytes = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > audioLimit) {
          callback(new Error("Audio exceeded its size limit."));
          return;
        }
        callback(null, chunk);
      },
    });
    const extension = url.pathname.toLowerCase().split(".").at(-1);
    const inferredType =
      extension === "mp3"
        ? "audio/mpeg"
        : extension === "m4a"
          ? "audio/mp4"
          : undefined;
    response.writeHead(200, {
      ...relayResponseHeaders,
      "content-type":
        (type === "application/octet-stream" && inferredType) || type,
      ...(length && { "content-length": length }),
    });
    await pipeline(media, limit, response, { signal });
  } finally {
    media.destroy();
  }
}

async function relay(
  request: IncomingMessage,
  response: ServerResponse,
  wantsAudio: boolean,
  managed: ReadonlyMap<string, URL>,
) {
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
    response.writeHead(403, relayResponseHeaders).end();
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405, { ...relayResponseHeaders, allow: "POST" }).end();
    return;
  }
  if (
    request.headers["content-type"] !== "application/json" ||
    request.headers["content-encoding"]
  ) {
    response.writeHead(415, relayResponseHeaders).end();
    return;
  }
  if (Number(request.headers["content-length"]) > requestLimit) {
    response.writeHead(413, relayResponseHeaders).end();
    return;
  }

  const ownHost = new URL(`http://${host}`).hostname;
  let allowed: URL | undefined;
  let feed: URL;
  let audio: URL | undefined;
  try {
    const input: unknown = JSON.parse(
      (await readBody(request, requestLimit)).toString("utf8"),
    );
    if (
      !input ||
      typeof input !== "object" ||
      !("feed" in input) ||
      typeof input.feed !== "string"
    ) {
      throw new Error("A feed URL is required.");
    }
    feed = relayDestination(input.feed, ownHost);
    if (!wantsAudio && input.feed === feed.href)
      allowed = managed.get(input.feed);
    if (wantsAudio) {
      if (!("url" in input) || typeof input.url !== "string") {
        throw new Error("An audio URL is required.");
      }
      audio = relayDestination(input.url, ownHost);
    }
  } catch {
    response.writeHead(400, relayResponseHeaders).end();
    return;
  }

  const abort = new AbortController();
  response.once("close", () => {
    if (!response.writableEnded) abort.abort();
  });
  try {
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]);
    const { body, url } = allowed
      ? await fetchManagedFeed(allowed, signal)
      : await loadFeed(feed, ownHost, signal);
    if (!audio) {
      response
        .writeHead(200, {
          ...relayResponseHeaders,
          "content-type": "application/octet-stream",
          [feedSourceHeader]: url.href,
        })
        .end(body);
      return;
    }

    if (!feedListsAudio(body.toString("utf8"), url, audio, ownHost)) {
      response.writeHead(422, relayResponseHeaders).end();
      return;
    }
    await streamAudio(
      audio,
      ownHost,
      response,
      AbortSignal.any([abort.signal, AbortSignal.timeout(15 * 60 * 1000)]),
    );
  } catch {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else response.writeHead(502, relayResponseHeaders).end();
  }
}

function attachRelay(
  server: { middlewares: Connect.Server },
  managed = managedFeeds(),
) {
  server.middlewares.use((request, response, next) => {
    if (request.url !== feedRelayRoute && request.url !== audioRelayRoute)
      return next();
    void relay(request, response, request.url === audioRelayRoute, managed);
  });
}

export function localRelay(): Plugin {
  return {
    name: "local-podcast-relay",
    configureServer(server) {
      attachRelay(server, managedFeeds(process.env.PODCAST_PROXY_FEEDS));
    },
    configurePreviewServer: attachRelay,
  };
}
