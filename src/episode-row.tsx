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
  onTogglePlayed,
}: Props) {
  return (
    <li className="episode-row" data-selected={selected || undefined}>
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
