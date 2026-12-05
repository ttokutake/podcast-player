import { type Episode, episodeId, type Show, webUrl } from "./catalog";

const itunesNamespace = "http://www.itunes.com/dtds/podcast-1.0.dtd";

export async function loadShow(url: string): Promise<Show> {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw new Error(
      `フィードの取得に失敗しました（HTTP ${response.status}）。`,
    );
  const xml = new DOMParser().parseFromString(
    await response.text(),
    "application/xml",
  );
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
      const audioUrl = webUrl(source, response.url || url);
      const guid = item.querySelector(":scope > guid")?.textContent?.trim();
      const id = episodeId(url, guid || audioUrl);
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
      artworkUrl = webUrl(artwork, response.url || url);
    } catch {
      // A malformed cover URL does not prevent subscribing to the feed.
    }
  }

  return {
    url,
    artworkUrl,
    title:
      channel.querySelector(":scope > title")?.textContent?.trim() ||
      new URL(url).hostname,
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
    shows.map(({ url }) => fetchShow(url)),
  );
  return {
    shows: results.map((result, index) =>
      result.status === "fulfilled" ? result.value : shows[index],
    ),
    failed: shows.filter((_, index) => results[index].status === "rejected"),
  };
}
