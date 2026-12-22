import {
  feedRelayRoute,
  feedSourceHeader,
  relayRequest,
} from "./audio-relay-route";
import { type Episode, episodeId, type Show, webUrl } from "./catalog";
import { chapterSource } from "./chapters";
import { escapeBareRssAmpersands } from "./rss-text";

const itunesNamespace = "http://www.itunes.com/dtds/podcast-1.0.dtd";

function episodeDescription(item: Element) {
  const element =
    item.querySelector(":scope > description") ??
    item.getElementsByTagNameNS(itunesNamespace, "summary")[0];
  if (!element) return;
  const raw = (
    element.childElementCount ? element.innerHTML : element.textContent
  )?.trim();
  if (!raw) return;
  let text = raw.slice(0, 32768);
  // Use the browser's safe HTML parser in an inert template. Older browsers
  // keep the source as literal text. No feed nodes enter the live document.
  if (/[<&]/.test(text)) {
    const template = document.createElement("template");
    if ("setHTML" in template && typeof template.setHTML === "function") {
      template.setHTML(text);
      const fragment = template.content;
      for (const node of fragment.querySelectorAll(
        "br, p, div, li, h1, h2, h3, h4, h5, h6",
      ))
        node.after("\n");
      text = fragment.textContent ?? "";
    }
  }
  text = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return;
  return text.length > 4096
    ? `${text.slice(0, 4095).replace(/[\uD800-\uDBFF]$/, "")}…`
    : text;
}

async function fetchFeed(url: string) {
  const options = {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(15000),
  } as const;
  try {
    const response = await fetch(url, options);
    return { response, baseUrl: response.url || url };
  } catch {
    // Retry through the same-origin relay when the browser cannot fetch the feed.
  }
  const response = await fetch(feedRelayRoute, {
    ...options,
    signal: AbortSignal.timeout(20000),
    ...relayRequest({ feed: url }),
  });
  return { response, baseUrl: response.headers.get(feedSourceHeader) || url };
}

export async function loadShow(
  url: string,
  { keepSubscriptionUrl = false } = {},
): Promise<Show> {
  const { response, baseUrl } = await fetchFeed(url);
  if (!response.ok)
    throw new Error(
      `フィードの取得に失敗しました（HTTP ${response.status}）。`,
    );
  const showUrl = keepSubscriptionUrl ? url : webUrl(baseUrl);
  const sourceXml = await response.text();
  const parser = new DOMParser();
  let xml = parser.parseFromString(sourceXml, "application/xml");
  if (xml.querySelector("parsererror")) {
    const repaired = escapeBareRssAmpersands(sourceXml);
    if (repaired !== sourceXml)
      xml = parser.parseFromString(repaired, "application/xml");
  }
  const channel = xml.querySelector("rss > channel");
  if (!channel || xml.querySelector("parsererror"))
    throw new Error("有効なRSSフィードを確認できませんでした。");

  const episodes = new Map<string, Episode>();
  for (const item of channel.querySelectorAll(":scope > item")) {
    const enclosure = item.querySelector(":scope > enclosure");
    const source = enclosure?.getAttribute("url")?.trim();
    const type = enclosure?.getAttribute("type")?.toLowerCase();
    if (
      !source ||
      (type &&
        !type.startsWith("audio/") &&
        type !== "application/octet-stream")
    )
      continue;
    try {
      const audioUrl = webUrl(source, baseUrl);
      const guid = item.querySelector(":scope > guid")?.textContent?.trim();
      const id = episodeId(showUrl, guid || audioUrl);
      const date = Date.parse(
        item.querySelector(":scope > pubDate")?.textContent ?? "",
      );
      const numberText =
        item
          .getElementsByTagNameNS(itunesNamespace, "episode")[0]
          ?.textContent?.trim() ?? "";
      const number = /^\d+$/.test(numberText) ? Number(numberText) : NaN;
      if (!episodes.has(id)) {
        episodes.set(id, {
          id,
          audioUrl,
          title:
            item.querySelector(":scope > title")?.textContent?.trim() ||
            "タイトルなし",
          publishedAt: Number.isFinite(date) ? date : 0,
          episodeNumber: Number.isSafeInteger(number) ? number : undefined,
          description: episodeDescription(item),
          chapters: chapterSource(item, baseUrl),
        });
      }
    } catch {
      // Leave invalid enclosure URLs out of the episode list.
    }
  }
  if (episodes.size === 0)
    throw new Error("再生できる音声がRSSに見つかりませんでした。");

  const itunesImage = Array.from(channel.children).find(
    (element) =>
      element.localName === "image" && element.namespaceURI === itunesNamespace,
  );
  const artwork =
    channel.querySelector(":scope > image > url")?.textContent?.trim() ||
    itunesImage?.getAttribute("href")?.trim();
  let artworkUrl: string | undefined;
  if (artwork) {
    try {
      artworkUrl = webUrl(artwork, baseUrl);
    } catch {
      // A malformed cover URL does not prevent subscribing to the feed.
    }
  }

  return {
    url: showUrl,
    artworkUrl,
    title:
      channel.querySelector(":scope > title")?.textContent?.trim() ||
      new URL(showUrl).hostname,
    episodes: [...episodes.values()].sort(
      (a, b) => b.publishedAt - a.publishedAt,
    ),
  };
}

export async function refreshSubscriptions(
  shows: Show[],
  fetchShow: (url: string) => Promise<Show> = (url) =>
    loadShow(url, { keepSubscriptionUrl: true }),
) {
  const results = await Promise.allSettled(
    shows.map(({ url }) => fetchShow(url)),
  );
  return {
    shows: results.map((result, index) =>
      result.status === "fulfilled" ? result.value : shows[index],
    ),
    failed: shows.filter((_, index) => results[index].status === "rejected"),
  };
}
