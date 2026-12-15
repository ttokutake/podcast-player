import { relayDestination } from "../server/relay-destination";

export type Chapter = { start: number; title: string };
const podlove = "http://podlove.org/simple-chapters";
const podcast = "https://podcastindex.org/namespace/1.0";
const limit = 256;
const maxBytes = 256 * 1024;

export function parseStart(value: string) {
  if (!/^(?:\d+|\d+:(?:[0-5]\d:)?[0-5]\d)(?:\.\d+)?$/.test(value)) return NaN;
  const parts = value.split(":");
  return parts.reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function chapter(start: unknown, title: unknown): Chapter[] {
  if (
    typeof start !== "number" ||
    !Number.isFinite(start) ||
    start < 0 ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 256
  )
    return [];
  return [{ start, title: title.trim() }];
}

function ordered(items: Chapter[]) {
  return items
    .sort((a, b) => a.start - b.start)
    .filter((item, i, all) => item.start !== all[i - 1]?.start);
}

export function chapterSource(item: Element, base: string) {
  const group = item.getElementsByTagNameNS(podlove, "chapters")[0];
  if (group?.parentElement === item && group.children.length <= limit) {
    const entries = ordered(
      Array.from(group.children).flatMap((el) =>
        el.namespaceURI === podlove && el.localName === "chapter"
          ? chapter(
              parseStart(el.getAttribute("start")?.trim() ?? ""),
              el.getAttribute("title"),
            )
          : [],
      ),
    );
    if (entries.length) return entries;
  }
  const link = item.getElementsByTagNameNS(podcast, "chapters")[0];
  const url = link?.getAttribute("url")?.trim();
  const type = link?.getAttribute("type")?.split(";")[0].trim().toLowerCase();
  if (
    url &&
    link.parentElement === item &&
    (type === "application/json+chapters" || type === "application/json")
  ) {
    try {
      return relayDestination(url, "localhost", new URL(base)).href;
    } catch {
      return undefined;
    }
  }
}

export function parseChapters(data: unknown) {
  if (
    !data ||
    typeof data !== "object" ||
    !("version" in data) ||
    typeof data.version !== "string" ||
    !/^1\.\d+(?:\.\d+)?$/.test(data.version) ||
    !("chapters" in data) ||
    !Array.isArray(data.chapters) ||
    data.chapters.length > limit
  )
    return [];
  return ordered(
    data.chapters.flatMap((entry) =>
      entry?.toc === false ? [] : chapter(entry?.startTime, entry?.title),
    ),
  );
}

async function download(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    credentials: "omit",
    mode: "cors",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    return [];
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maxBytes) {
      await reader.cancel();
      return [];
    }
    text += decoder.decode(value, { stream: true });
  }
  return parseChapters(JSON.parse(text + decoder.decode()));
}

export async function loadChapters(
  source: string,
  signal: AbortSignal,
): Promise<Chapter[]> {
  const url = relayDestination(source, "localhost").href;
  const cache = await globalThis.caches
    ?.open("podcast-player:chapters:v1")
    .catch(() => undefined);
  try {
    const entries = await download(
      url,
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    if (entries.length && cache) {
      // Keep chapter metadata separate from downloaded audio.
      void save(cache, url, entries).catch(() => {});
    }
    return entries;
  } catch {
    if (signal.aborted) return [];
    const saved = await cache?.match(url);
    return saved ? parseChapters(await saved.json()) : [];
  }
}

async function save(cache: Cache, url: string, entries: Chapter[]) {
  const chapters = entries.map(({ start, title }) => ({
    startTime: start,
    title,
  }));
  await cache.put(url, Response.json({ version: "1.0", chapters }));
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - 32)))
    await cache.delete(key);
}
