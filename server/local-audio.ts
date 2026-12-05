import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { Connect, Plugin } from "vite";
import {
  localAudioHeader,
  localAudioRoute,
  markTonightAudioTarget,
} from "../src/local-audio-url.ts";

const maxBytes = 512 * 1024 * 1024;

function reject(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "text/plain; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  response.end(message);
}

async function relay(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
) {
  const site = request.headers["sec-fetch-site"];
  if (
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      request.socket.remoteAddress ?? "",
    ) ||
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(
      request.headers.host ?? "",
    ) ||
    request.headers[localAudioHeader] !== "1" ||
    (site && site !== "same-origin")
  ) {
    reject(response, 403, "Local requests only.");
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("allow", "GET, HEAD");
    reject(response, 405, "Method not allowed.");
    return;
  }

  const input = url.searchParams.get("url");
  const target = input && markTonightAudioTarget(input);
  if (!input || !target) {
    reject(response, 400, "Unsupported audio URL.");
    return;
  }

  const controller = new AbortController();
  response.once("close", () => {
    if (!response.writableEnded) controller.abort();
  });
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(15 * 60 * 1000),
  ]);

  try {
    // Check the first hop against the exact public media URL embedded in the RSS enclosure.
    const redirect = await fetch(input, {
      method: "HEAD",
      redirect: "manual",
      signal,
    });
    const location = redirect.headers.get("location");
    await redirect.body?.cancel();
    if (
      redirect.status < 300 ||
      redirect.status >= 400 ||
      !location ||
      new URL(location, input).href !== target.href
    ) {
      reject(response, 502, "Unexpected media redirect.");
      return;
    }
    const media = await fetch(target, {
      method: request.method,
      redirect: "error",
      headers: { "accept-encoding": "identity" },
      signal,
    });
    const mimeType = (media.headers.get("content-type") ?? "")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (
      media.status !== 200 ||
      (!mimeType.startsWith("audio/") &&
        mimeType !== "application/octet-stream") ||
      (request.method === "GET" && !media.body)
    ) {
      await media.body?.cancel();
      reject(response, 502, "The upstream audio was unavailable.");
      return;
    }
    const length = media.headers.get("content-length");
    if (length && Number(length) > maxBytes) {
      await media.body?.cancel();
      reject(response, 413, "The audio file exceeded the local size limit.");
      return;
    }

    const headers: Record<string, string> = {
      "content-type": target.pathname.toLowerCase().endsWith(".m4a")
        ? "audio/mp4"
        : "audio/mpeg",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    };
    if (length && !media.headers.has("content-encoding"))
      headers["content-length"] = length;
    response.writeHead(200, headers);
    if (!media.body) {
      response.end();
      return;
    }

    let bytes = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          callback(new Error("The audio file exceeded the local size limit."));
          return;
        }
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(media.body as ReadableStream<Uint8Array>),
      limit,
      response,
      { signal },
    );
  } catch {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else reject(response, 502, "Could not reach the upstream audio server.");
  }
}

function attachRelay(server: { middlewares: Connect.Server }) {
  server.middlewares.use((request, response, next) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== localAudioRoute) return next();
    void relay(request, response, url);
  });
}

export function localAudioRelay(): Plugin {
  return {
    name: "local-podcast-audio",
    configureServer: attachRelay,
    configurePreviewServer: attachRelay,
  };
}
