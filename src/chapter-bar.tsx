import { useEffect, useState } from "react";
import { type Chapter, loadChapters } from "./chapters";
import { formatTime } from "./playback-rules";

export function ChapterBar({
  source,
  position,
  duration,
  seekTo,
}: {
  source: Chapter[] | string;
  position: number;
  duration: number;
  seekTo: (seconds: number) => void;
}) {
  const [remote, setRemote] = useState<Chapter[]>([]);
  useEffect(() => {
    if (typeof source !== "string") return;
    const controller = new AbortController();
    loadChapters(source, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setRemote(items);
      })
      .catch(() => {
        /* Optional metadata must never block playback. */
      });
    return () => controller.abort();
  }, [source]);

  const chapters = (Array.isArray(source) ? source : remote).filter(
    (c) => c?.start >= 0 && c.start < duration && typeof c.title === "string",
  );
  if (!chapters.length) return null;
  const current = chapters.reduce(
    (active, c, i) => (c.start <= position ? i : active),
    -1,
  );
  return (
    <div className="chapters">
      <label className="chapter-picker">
        <span className="chapter-title">
          {current < 0 ? "チャプター" : chapters[current].title}
        </span>
        <span className="chapter-count" aria-hidden="true">
          {current >= 0 && `${current + 1} / `}
          {chapters.length} ▾
        </span>
        <select
          aria-label="チャプターを選択"
          value={chapters[current]?.start ?? ""}
          onChange={(event) => seekTo(Number(event.currentTarget.value))}
        >
          <option disabled value="">
            チャプターを選択
          </option>
          {chapters.map(({ start, title }) => (
            <option key={start} value={start}>
              {formatTime(start)}　{title}
            </option>
          ))}
        </select>
      </label>
      <div className="chapter-marks">
        {chapters.map(({ start, title }, i) => {
          // Divide tap targets halfway between marks; the picker also exposes close neighbours.
          const at = (100 * start) / duration;
          const before = i ? start - chapters[i - 1].start : duration;
          const after = chapters[i + 1]
            ? chapters[i + 1].start - start
            : duration;
          const space = (100 * Math.min(before, after)) / duration;
          return (
            <button
              key={start}
              type="button"
              aria-label={`${title}の先頭へ ${formatTime(start)}`}
              aria-current={i === current ? "true" : undefined}
              style={{
                left: `${at}%`,
                width: `min(44px, ${space}%, calc(${2 * Math.min(at, 100 - at)}% + 16px))`,
              }}
              onClick={() => seekTo(start)}
            >
              <span className="chapter-tick" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
