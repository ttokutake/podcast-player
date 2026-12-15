import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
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
  onRedownload: () => void;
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
  onRedownload,
  onPlaylistChange,
  onMove,
  onTogglePlayed,
}: Props) {
  const labelId = useId();
  const statusId = useId();
  const status = canAdd ? undefined : download;
  const [dragging, setDragging] = useState(false);
  const dropMarker = useRef<HTMLElement>(null);
  useEffect(
    () => () => dropMarker.current?.removeAttribute("data-drop-edge"),
    [],
  );

  function clearDropMarker() {
    dropMarker.current?.removeAttribute("data-drop-edge");
    dropMarker.current = null;
  }

  function updateDropMarker(event: PointerEvent<HTMLButtonElement>) {
    const source = event.currentTarget.closest("li");
    const hovered = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-playlist-id]");
    if (!source || !hovered || source.parentElement !== hovered.parentElement) {
      clearDropMarker();
      return;
    }

    const { top, height } = hovered.getBoundingClientRect();
    const afterHovered = event.clientY >= top + height / 2;
    const movingDown = Boolean(
      source.compareDocumentPosition(hovered) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const target =
      movingDown === afterHovered
        ? hovered
        : movingDown
          ? hovered.previousElementSibling
          : hovered.nextElementSibling;

    if (
      !(target instanceof HTMLElement) ||
      target === source ||
      hovered === source
    ) {
      clearDropMarker();
      return;
    }
    if (dropMarker.current !== target) {
      clearDropMarker();
      target.dataset.dropEdge = movingDown ? "after" : "before";
      dropMarker.current = target;
    }
    return target.dataset.playlistId;
  }

  return (
    <li
      className="episode-row"
      data-selected={selected || undefined}
      data-playlist-id={canAdd ? undefined : item.id}
      data-dragging={dragging || undefined}
    >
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
          onLostPointerCapture={() => {
            clearDropMarker();
            setDragging(false);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              updateDropMarker(event);
            }
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const target = updateDropMarker(event);
            clearDropMarker();
            if (target) onMove(target);
          }}
          onKeyDown={(event) => {
            const row = event.currentTarget.closest("li");
            const target =
              event.key === "ArrowUp"
                ? row?.previousElementSibling
                : event.key === "ArrowDown"
                  ? row?.nextElementSibling
                  : null;
            if (!(target instanceof HTMLElement) || !target.dataset.playlistId)
              return;
            event.preventDefault();
            onMove(target.dataset.playlistId);
          }}
        >
          <Icon name="grip" />
        </button>
      )}
      <button
        className="episode"
        type="button"
        aria-pressed={selected}
        aria-labelledby={status ? labelId : undefined}
        aria-describedby={status ? statusId : undefined}
        onClick={onSelect}
      >
        {status ? (
          <span
            className="playlist-cover"
            id={statusId}
            role="img"
            aria-label={downloadLabels[status]}
          >
            <Cover title={artworkTitle} url={artworkUrl} />
            {status !== "ready" && (
              <span className={`download-state ${status}`}>
                <Icon name={status === "downloading" ? "spinner" : "warning"} />
              </span>
            )}
          </span>
        ) : (
          <Cover title={artworkTitle} url={artworkUrl} />
        )}
        <span className="episode-text" id={labelId}>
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
          <PlaylistActions
            title={item.title}
            download={download}
            onRemove={onPlaylistChange}
            onRedownload={onRedownload}
          />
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

function PlaylistActions({
  title,
  download,
  onRemove,
  onRedownload,
}: {
  title: string;
  download?: DownloadStatus;
  onRemove: () => void;
  onRedownload: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  function choose(action: () => void) {
    actions.current?.hidePopover();
    trigger.current?.focus();
    action();
  }
  return (
    <>
      <button
        ref={trigger}
        className="episode-action"
        type="button"
        aria-label={`エピソードの操作: ${title}`}
        popoverTarget={id}
      >
        <Icon name="more" />
      </button>
      <div
        ref={actions}
        id={id}
        className="show-actions playlist-actions"
        popover="auto"
      >
        <button
          type="button"
          disabled={!download || download === "downloading"}
          onClick={() => choose(onRedownload)}
        >
          <Icon name="retry" />
          音声を再ダウンロード
        </button>
        <button
          type="button"
          className="danger-action"
          aria-label={`プレイリストから削除: ${title}`}
          onClick={() => choose(onRemove)}
        >
          <Icon name="trash" />
          プレイリストから削除
        </button>
      </div>
    </>
  );
}
