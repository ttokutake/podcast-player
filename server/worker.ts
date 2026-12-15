import {
  audioBytes,
  audioBytesHeader,
  audioRelayHeader,
  audioRelayRoute,
  feedRelayRoute,
  feedSourceHeader,
  hasPartialAudioRange,
  identityBytes,
} from "../src/audio-relay-route";
import { relayDestination as destination } from "./relay-destination";
import {
  audioLimit,
  feedLimit,
  relayResponseHeaders,
  requestLimit,
} from "./relay-policy.ts";

type Environment = {
  AUDIO_RATE_LIMIT: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
  RELAY_RATE_LIMIT: Environment["AUDIO_RATE_LIMIT"];
};

// HTMLRewriter is provided by the Workers runtime.
declare class HTMLRewriter {
  on(
    selector: string,
    handler: {
      element(element: { getAttribute(name: string): string | null }): void;
    },
  ): HTMLRewriter;
  transform(response: Response): Response;
}

const xmlEntities: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

function reject(status: number) {
  return new Response(null, { status, headers: relayResponseHeaders });
}

async function fetchUpstream(url: URL, ownHost: string, signal: AbortSignal) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetch(url, { redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status))
      return { response, url };
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) break;
    url = destination(location, ownHost, url);
  }
  throw new Error("Unexpected upstream redirect.");
}

function limitedBody(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  let bytes = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      bytes += value.byteLength;
      if (bytes > limit) {
        controller.error(new Error("Response exceeded its size limit."));
        await reader.cancel();
        return;
      }
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

// Provided by Workers. The runtime enforces the byte count and sets
// Content-Length without pulling each known-size audio chunk through JS.
declare class FixedLengthStream {
  constructor(length: number);
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

function audioBody(body: ReadableStream<Uint8Array>, expected?: number) {
  if (!expected) return limitedBody(body, audioLimit);
  const { readable, writable } = new FixedLengthStream(expected);
  // pipeTo propagates source failures to the reader and cancels on disconnect.
  void body.pipeTo(writable).catch(() => {});
  return readable;
}

async function feedContainsAudio(
  feed: URL,
  audio: URL,
  ownHost: string,
  signal: AbortSignal,
) {
  const { response, url } = await fetchUpstream(feed, ownHost, signal);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    return false;
  }

  let matched = false;
  const parsed = new HTMLRewriter()
    .on("rss channel item enclosure", {
      element(element) {
        const source = element
          .getAttribute("url")
          ?.replace(
            /&(amp|apos|gt|lt|quot);/g,
            (_, name: string) => xmlEntities[name],
          )
          .trim();
        if (!source || matched) return;
        const type = element.getAttribute("type")?.toLowerCase();
        if (
          type &&
          !type.startsWith("audio/") &&
          type !== "application/octet-stream"
        )
          return;
        try {
          matched = destination(source, ownHost, url).href === audio.href;
        } catch {
          // Skip invalid enclosures.
        }
      },
    })
    .transform(new Response(limitedBody(response.body, feedLimit)));
  await parsed.body?.pipeTo(new WritableStream());
  return matched;
}

async function relayFeed(feed: URL, ownHost: string, signal: AbortSignal) {
  const { response, url } = await fetchUpstream(feed, ownHost, signal);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    return reject(502);
  }
  const bytes = await new Response(
    limitedBody(response.body, feedLimit),
  ).arrayBuffer();
  let rss = false;
  const parsed = new HTMLRewriter()
    .on("rss channel", {
      element() {
        rss = true;
      },
    })
    .transform(new Response(bytes));
  await parsed.body?.pipeTo(new WritableStream());
  if (!rss) return reject(422);
  return new Response(bytes, {
    headers: {
      ...relayResponseHeaders,
      "content-type": "application/octet-stream",
      [feedSourceHeader]: url.href,
    },
  });
}

export default {
  async fetch(request: Request, env: Environment) {
    const url = new URL(request.url);
    if (url.pathname !== audioRelayRoute && url.pathname !== feedRelayRoute)
      return reject(404);
    if (request.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { ...relayResponseHeaders, allow: "POST" },
      });
    const ip = request.headers.get("cf-connecting-ip");
    const site = request.headers.get("sec-fetch-site");
    if (
      !ip ||
      request.headers.get(audioRelayHeader) !== "1" ||
      (site && site !== "same-origin")
    )
      return reject(403);
    if (
      request.headers.get("content-type") !== "application/json" ||
      request.headers.has("content-encoding") ||
      !request.body
    )
      return reject(415);
    if (Number(request.headers.get("content-length")) > requestLimit)
      return reject(413);

    const ownHost = url.hostname.replace(/\.$/, "");
    let feed: URL;
    let audio: URL | undefined;
    try {
      const input: unknown = await new Response(
        limitedBody(request.body, requestLimit),
      ).json();
      if (
        !input ||
        typeof input !== "object" ||
        !("feed" in input) ||
        typeof input.feed !== "string"
      )
        return reject(400);
      feed = destination(input.feed, ownHost);
      if (url.pathname === audioRelayRoute) {
        if (!("url" in input) || typeof input.url !== "string")
          return reject(400);
        audio = destination(input.url, ownHost);
      }
    } catch {
      return reject(400);
    }

    try {
      if (
        !(await env.AUDIO_RATE_LIMIT.limit({ key: ip })).success ||
        !(await env.RELAY_RATE_LIMIT.limit({ key: "all" })).success
      )
        return reject(429);
      const feedSignal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(15000),
      ]);
      if (!audio) return await relayFeed(feed, ownHost, feedSignal);
      if (!(await feedContainsAudio(feed, audio, ownHost, feedSignal)))
        return reject(422);
      const audioSignal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(300000),
      ]);
      const { response } = await fetchUpstream(audio, ownHost, audioSignal);
      const type = response.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();
      const expected = identityBytes(response.headers);
      const length = audioBytes(response.headers.get("content-length")) ?? 0;
      if (
        response.status !== 200 ||
        !response.body ||
        (!type?.startsWith("audio/") && type !== "application/octet-stream") ||
        hasPartialAudioRange(response.headers.get("content-range")) ||
        length > audioLimit
      ) {
        await response.body?.cancel();
        return reject(length > audioLimit ? 413 : 502);
      }
      return new Response(audioBody(response.body, expected), {
        headers: {
          ...relayResponseHeaders,
          "content-type": type,
          ...(expected && { [audioBytesHeader]: String(expected) }),
        },
      });
    } catch {
      return reject(502);
    }
  },
};
