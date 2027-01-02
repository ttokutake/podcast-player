import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import type { Episode } from "./catalog";
import {
  Cover,
  type DownloadStatus,
  downloadLabels,
} from "./episode-presentation";
import { Icon } from "./icons";
import type { LibraryView } from "./library-storage";

type Props = {
  item: Episode;
  details: string;
  artworkUrl?: string;
  artworkTitle: string;
  view: LibraryView;
  added: boolean;
  download?: DownloadStatus;
  selected: boolean;
  playing: boolean;
  played: boolean;
  onSelect: () => void;
  onPlay?: () => void;
  onRedownload: () => void;
  onPlaylistChange: () => void;
  onMove?: (targetId: string) => void;
  onTogglePlayed: () => void;
};

export function EpisodeRow(props: Props) {
  const {
    item,
    details,
    artworkUrl,
    artworkTitle,
    view,
    added,
    download,
    selected,
    playing,
    onSelect,
    onPlay,
    onMove,
  } = props;
  const labelId = useId();
  const statusId = useId();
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
    const list = source?.parentElement;
    const { clientX, clientY } = event;
    const hit = document.elementFromPoint(clientX, clientY);
    let hovered = hit?.closest("[data-playlist-id]");
    // 最終行の真下にあるプレイリストの余白も末尾として扱う。
    if (hit === list?.parentElement && list?.lastElementChild) {
      const last = list.lastElementChild;
      const { left, right, bottom } = last.getBoundingClientRect();
      if (clientX >= left && clientX < right && clientY >= bottom) {
        hovered = last;
      }
    }
    if (!source || !hovered || source.parentElement !== hovered.parentElement) {
      clearDropMarker();
      return;
    }

    const { top, height } = hovered.getBoundingClientRect();
    const afterHovered = clientY >= top + height / 2;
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

  const label = (
    <span className="episode-text" id={labelId}>
      {playing && (
        <span className="playing-label" aria-hidden="true">
          再生中
        </span>
      )}
      <strong>{item.title}</strong>
      {details && <span>{details}</span>}
    </span>
  );

  const inPlaylist = view === "playlist";
  const titleAction = added
    ? {
        name: playing ? "再生中" : "再生",
        onClick: download === "ready" && !playing ? onPlay : undefined,
      }
    : { name: "プレイリストに追加する", onClick: props.onPlaylistChange };
  const select = (
    <button
      className={inPlaylist ? "episode" : "episode-cover"}
      type="button"
      aria-pressed={selected}
      aria-labelledby={labelId}
      aria-describedby={download ? statusId : undefined}
      title={inPlaylist ? undefined : "プレイヤーで開く"}
      onClick={inPlaylist ? onPlay : onSelect}
    >
      {download ? (
        <span
          className="playlist-cover"
          id={statusId}
          role="img"
          aria-label={downloadLabels[download]}
        >
          <Cover title={artworkTitle} url={artworkUrl} />
          {download !== "ready" && (
            <span className={`download-state ${download}`}>
              <Icon name={download === "downloading" ? "spinner" : "warning"} />
            </span>
          )}
        </span>
      ) : (
        <Cover title={artworkTitle} url={artworkUrl} />
      )}
      {inPlaylist && label}
    </button>
  );

  return (
    <li
      className="episode-row"
      data-selected={selected || undefined}
      data-playlist-id={inPlaylist ? item.id : undefined}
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
      {inPlaylist ? (
        select
      ) : (
        <div className="episode">
          {select}
          <button
            type="button"
            className="episode-add"
            aria-label={`${titleAction.name}: ${item.title}`}
            aria-describedby={download ? statusId : undefined}
            aria-disabled={!titleAction.onClick}
            onClick={titleAction.onClick}
          >
            {label}
          </button>
        </div>
      )}
      {view === "latest" ? (
        <LatestActions {...props} />
      ) : (
        <EpisodeMenu {...props} />
      )}
    </li>
  );
}

function LatestActions({
  item,
  added,
  onPlaylistChange,
  onTogglePlayed,
}: Props) {
  const action = added ? "プレイリストから削除" : "プレイリストに追加";
  return (
    <div className="episode-actions">
      <button
        className="episode-action"
        type="button"
        aria-label={`${action}: ${item.title}`}
        aria-description={added ? "プレイリストに追加済み" : undefined}
        aria-haspopup={added ? "dialog" : undefined}
        title={action}
        onClick={onPlaylistChange}
      >
        <Icon name={added ? "trash" : "playlist-add"} />
      </button>
      <button
        className="episode-action"
        type="button"
        aria-label={`再生済みにする: ${item.title}`}
        title="再生済みにする"
        onClick={onTogglePlayed}
      >
        <Icon name="check" />
      </button>
    </div>
  );
}

function EpisodeMenu({
  item,
  view,
  added,
  played,
  download,
  onRedownload,
  onPlaylistChange,
  onTogglePlayed,
}: Props) {
  const { title } = item;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  function choose(action: () => void) {
    actions.current?.hidePopover();
    trigger.current?.focus();
    action();
  }
  return (
    <div className="episode-actions">
      <button
        ref={trigger}
        className="episode-action"
        type="button"
        aria-label={`エピソードの操作: ${title}`}
        popoverTarget={id}
      >
        <Icon name="more" />
      </button>
      <div ref={actions} id={id} className="show-actions" popover="auto">
        {view === "playlist" && (
          <button
            type="button"
            disabled={!download || download === "downloading"}
            onClick={() => choose(onRedownload)}
          >
            音声を再ダウンロード
          </button>
        )}
        <button
          type="button"
          className={added ? "danger-action" : undefined}
          aria-label={added ? `プレイリストから削除: ${title}` : undefined}
          onClick={() => choose(onPlaylistChange)}
        >
          {added ? "プレイリストから削除" : "プレイリストに追加"}
        </button>
        {view === "shows" && (
          <button type="button" onClick={() => choose(onTogglePlayed)}>
            {played ? "未再生に戻す" : "再生済みにする"}
          </button>
        )}
      </div>
    </div>
  );
}
