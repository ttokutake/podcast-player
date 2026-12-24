import {
  feedRelayRoute,
  feedSourceHeader,
  relayRequest,
} from "./audio-relay-route";
import { type Episode, episodeId, type Show, webUrl } from "./catalog";
import { chapterSource } from "./chapters";
import { escapeBareRssAmpersands } from "./rss-text";

const itunesNamespace = "http://www.itunes.com/dtds/podcast-1.0.dtd";

function fetchFeed(url: string, method: NonNullable<Show["feedMethod"]>) {
  const options = {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(method === "relay" ? 20000 : 15000),
  } as const;
  return method === "relay"
    ? fetch(feedRelayRoute, { ...options, ...relayRequest({ feed: url }) })
    : fetch(url, options);
}

export async function loadShow(
  url: string,
  {
    keepSubscriptionUrl = false,
    feedMethod,
  }: {
    keepSubscriptionUrl?: boolean;
    feedMethod?: Show["feedMethod"];
  } = {},
): Promise<Show> {
  let method = feedMethod ?? "direct";
  let response = await fetchFeed(url, method).catch(() => undefined);
  // Only retry a transport failure or an unavailable relay, never a direct HTTP error.
  if (!response || (method === "relay" && response.status >= 500)) {
    method = method === "direct" ? "relay" : "direct";
    response = await fetchFeed(url, method);
  }
  if (!response.ok)
    throw new Error(
      `フィードの取得に失敗しました（HTTP ${response.status}）。`,
    );
  const baseUrl =
    (method === "relay"
      ? response.headers.get(feedSourceHeader)
      : response.url) || url;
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
    // A single network failure cannot distinguish a CORS change from a brief outage.
    // Give a previously working direct URL one more chance on the next refresh.
    feedMethod:
      feedMethod === "direct" && method === "relay" ? undefined : method,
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
  fetchShow = loadShow,
) {
  const results = await Promise.allSettled(
    shows.map(({ url, feedMethod }) =>
      fetchShow(url, { keepSubscriptionUrl: true, feedMethod }),
    ),
  );
  return {
    shows: results.map((result, index) =>
      result.status === "fulfilled" ? result.value : shows[index],
    ),
    failed: shows.filter((_, index) => results[index].status === "rejected"),
  };
}
