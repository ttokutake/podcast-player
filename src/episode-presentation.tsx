import type { Episode } from "./catalog";

function episodeDate(item: Episode) {
  return item.publishedAt
    ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" }).format(
        item.publishedAt,
      )
    : "";
}

export function episodeDetails(
  item: Episode,
  showTitle?: string,
  includeDate = true,
) {
  const number = item.episodeNumber;
  return [
    showTitle,
    typeof number === "number" && Number.isSafeInteger(number) && number >= 0
      ? `#${number}`
      : "",
    includeDate ? episodeDate(item) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Cover({ title, url }: { title: string; url?: string }) {
  return (
    <span className="cover" aria-hidden="true">
      <span>{Array.from(title.trim())[0] || "♪"}</span>
      {url && /^https?:\/\//i.test(url) && (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
    </span>
  );
}

export const downloadLabels = {
  downloading: "ダウンロード中",
  ready: "ダウンロード済み",
  failed: "ダウンロードできませんでした",
};

export type DownloadStatus = keyof typeof downloadLabels;
