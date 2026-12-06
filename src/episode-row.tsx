import { useState } from "react";
import type { Episode } from "./catalog";
import {
  Cover,
  type DownloadStatus,
  downloadLabels,
} from "./episode-presentation";
import { Icon } from "./icons";

type Props = {
  item: Episode;
  details: string;
  artworkUrl?: string;
  artworkTitle: string;
  canAdd: boolean;
  added: boolean;
  download?: DownloadStatus;
  selected: boolean;
  playing: boolean;
  played: boolean;
  onSelect: () => void;
  onPlaylistChange: () => void;
  onMove?: (targetId: string) => void;
  onTogglePlayed: () => void;
};

export function EpisodeRow({
  item,
  details,
  artworkUrl,
  artworkTitle,
  canAdd,
  added,
  download,
  selected,
  playing,
  played,
  onSelect,
  onPlaylistChange,
  onMove,
  onTogglePlayed,
}: Props) {
  const [dragging, setDragging] = useState(false);

  return (
    <li
      className="episode-row"
      data-selected={selected || undefined}
      data-playlist-id={canAdd ? undefined : item.id}
      data-dragging={dragging || undefined}
    >
      <button
        className="episode"
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
      >
        <Cover title={artworkTitle} url={artworkUrl} />
        <span className="episode-text">
          {playing && (
            <span className="playing-label" aria-hidden="true">
              再生中
            </span>
          )}
          <strong>{item.title}</strong>
          {details && <span>{details}</span>}
        </span>
      </button>
      <div className="episode-actions">
        {onMove && (
          <button
            type="button"
            className="episode-action reorder-handle"
            aria-label={`並べ替え: ${item.title}`}
            aria-keyshortcuts="ArrowUp ArrowDown"
            title="ドラッグ、または上下キーで並べ替え"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(true);
            }}
            onLostPointerCapture={() => setDragging(false)}
            onPointerUp={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId))
                return;
              const target = document
                .elementFromPoint(event.clientX, event.clientY)
                ?.closest<HTMLElement>("[data-playlist-id]");
              if (target?.dataset.playlistId) onMove(target.dataset.playlistId);
            }}
            onKeyDown={(event) => {
              const row = event.currentTarget.closest("li");
              const target =
                event.key === "ArrowUp"
                  ? row?.previousElementSibling
                  : event.key === "ArrowDown"
                    ? row?.nextElementSibling
                    : null;
              if (
                !(target instanceof HTMLElement) ||
                !target.dataset.playlistId
              )
                return;
              event.preventDefault();
              onMove(target.dataset.playlistId);
            }}
          >
            <Icon name="grip" />
          </button>
        )}
        {canAdd ? (
          <button
            type="button"
            aria-label={
              added
                ? `プレイリストに追加済み: ${item.title}`
                : `プレイリストに追加: ${item.title}`
            }
            disabled={added}
            aria-busy={download === "downloading"}
            title={download && downloadLabels[download]}
            className={
              download === "downloading"
                ? "episode-action downloading"
                : "episode-action"
            }
            onClick={onPlaylistChange}
          >
            <Icon
              name={
                download === "downloading"
                  ? "spinner"
                  : download === "failed"
                    ? "download-error"
                    : added
                      ? "playlist-added"
                      : "playlist-add"
              }
            />
          </button>
        ) : (
          <button
            className="episode-action"
            type="button"
            aria-label={`プレイリストから削除: ${item.title}`}
            onClick={onPlaylistChange}
          >
            <Icon name="trash" />
          </button>
        )}
        {!canAdd && download && (
          <span
            className={
              download === "downloading"
                ? "download-state downloading"
                : "download-state"
            }
            role="img"
            aria-label={downloadLabels[download]}
            title={downloadLabels[download]}
          >
            <Icon
              name={
                download === "downloading"
                  ? "spinner"
                  : download === "ready"
                    ? "download-ready"
                    : "download-error"
              }
            />
          </span>
        )}
        {canAdd && (
          <button
            className="episode-action"
            type="button"
            aria-label={`${played ? "未再生に戻す" : "再生済み"}: ${item.title}`}
            data-played={played || undefined}
            onClick={onTogglePlayed}
          >
            <Icon name={played ? "undo" : "check"} />
          </button>
        )}
      </div>
    </li>
  );
}
