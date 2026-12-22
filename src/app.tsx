import { useEffect, useEffectEvent, useState } from "react";
import {
  type Episode,
  findEpisode,
  movePlaylistEpisode,
  type Show,
} from "./catalog";
import { ConfirmDialog } from "./confirm-dialog";
import { isCellularConnection } from "./download-network";
import { requestDownloadPersistence, useEpisodeDownloads } from "./downloads";
import { EpisodeRow } from "./episode-row";
import { Icon } from "./icons";
import {
  type LibraryView,
  readLibraryView,
  writeLibraryView,
} from "./library-storage";
import { LibraryViews } from "./library-views";
import { Player } from "./player";
import { useLibrary } from "./use-library";
import { usePlayback } from "./use-playback";

type PendingAction =
  | { kind: "show"; show: Show }
  | { kind: "redownload"; episode: Episode }
  | { kind: "episode"; episode: Episode };

export function App() {
  const library = useLibrary();
  const { playlist, refreshing, refreshShows, shows } = library;
  const [view, setView] = useState(() => readLibraryView() ?? "shows");
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction>();
  const [toast, setToast] = useState<{ message: string }>();
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const refreshLibrary = useEffectEvent(() => {
    void refreshShows();
  });
  useEffect(() => {
    writeLibraryView(view);
    if (view !== "playlist") refreshLibrary();
  }, [view]);

  function notify(message: string) {
    setToast({ message });
  }

  function selectView(next: LibraryView) {
    setView(next);
    setPlayerExpanded(false);
  }

  const { downloads, canReuse, redownload, markCompleted } =
    useEpisodeDownloads(playlist, shows);
  const player = usePlayback(
    shows,
    playlist,
    downloads,
    library.savePlaylist,
    markCompleted,
  );

  function addEpisode(item: Episode) {
    if (playlist.some(({ id }) => id === item.id)) return;
    const next = [
      ...playlist,
      { ...item, description: undefined, downloadReleased: false },
    ];
    const saved = library.savePlaylist(next);
    if (saved) {
      player.playlistChanged(next);
      requestDownloadPersistence();
    }
    notify(
      saved
        ? "プレイリストに追加しました。"
        : "プレイリストへの追加を保存できませんでした。",
    );
  }

  // Resolve cellular additions in order against the latest playlist.
  const [checks, setChecks] = useState<string[]>([]);
  const checking = checks[0];
  const finishCheck = useEffectEvent((id: string, available: boolean) => {
    setChecks((ids) => ids.slice(1));
    const item = findEpisode(shows, id)?.episode;
    if (!item || playlist.some((entry) => entry.id === id)) return;
    if (available) addEpisode(item);
    else notify("WiFiに接続してください");
  });
  useEffect(() => {
    if (!checking) return;
    let active = true;
    void canReuse(checking).then((available) => {
      if (active) finishCheck(checking, available);
    });
    return () => {
      active = false;
    };
  }, [checking, canReuse]);

  function removeShow(show: Show) {
    const next = library.removeShow(show, player.getSavedPlayback());
    if (!next) {
      notify("番組の削除をブラウザに保存できませんでした。");
      return;
    }
    player.playlistChanged(next.playlist);
    if (player.episode && !next.playback.episodeId) setPlayerExpanded(false);
    player.showRemoved(show.url, next.playback);
    notify("番組を削除しました。");
  }

  function requestDownload(item: Episode, confirmed = false) {
    const queued = playlist.find(({ id }) => id === item.id);
    const status = downloads.get(item.id)?.status;
    if (!queued || !status) return;
    const selected = player.episode?.id === item.id;
    // The pause event may still be queued when the menu is activated.
    if (selected && player.audio.current?.paused === false)
      return notify("先に再生を一時停止してください。");
    if (isCellularConnection()) return notify("WiFiに接続してください");
    if (status === "ready" && !confirmed) {
      setPendingAction({ kind: "redownload", episode: item });
      return;
    }
    if (selected) player.unloadAudio();
    redownload(queued);
  }

  function confirmAction(removal: PendingAction) {
    if (removal.kind === "redownload")
      return requestDownload(removal.episode, true);
    if (removal.kind === "show") {
      removeShow(removal.show);
      return;
    }
    const { id } = removal.episode;
    const next = playlist.filter((item) => item.id !== id);
    if (next.length === playlist.length) return;
    const saved = library.savePlaylist(next);
    if (saved && player.playlistEpisodeRemoved(id, next)) {
      setPlayerExpanded(false);
    }
    notify(
      saved
        ? "プレイリストから削除しました。"
        : "プレイリストからの削除を保存できませんでした。",
    );
  }

  function moveEpisode(id: string, targetId: string) {
    const next = movePlaylistEpisode(playlist, id, targetId);
    if (next === playlist) return;
    if (library.savePlaylist(next)) player.playlistReordered(next);
  }

  function renderEpisode(item: Episode, details: string, show?: Show) {
    const queued = playlist.find(({ id }) => id === item.id);
    const selected = item.id === player.episode?.id;
    const played = player.played.includes(item.id);
    return (
      <EpisodeRow
        key={item.id}
        item={item}
        details={details}
        artworkUrl={show?.artworkUrl}
        artworkTitle={show?.title ?? item.title}
        canAdd={view !== "playlist"}
        added={Boolean(queued)}
        download={
          queued && !queued.downloadReleased
            ? (downloads.get(item.id)?.status ?? "downloading")
            : undefined
        }
        selected={selected}
        playing={selected && player.playing}
        played={played}
        onRedownload={() => requestDownload(item)}
        onSelect={() => void player.selectEpisode(item, view === "playlist")}
        onMove={
          view === "playlist" && playlist.length > 1
            ? (target) => moveEpisode(item.id, target)
            : undefined
        }
        onPlaylistChange={() => {
          if (view === "playlist") {
            setPendingAction({ kind: "episode", episode: item });
            return;
          }
          if (isCellularConnection()) {
            setChecks((ids) =>
              ids.includes(item.id) ? ids : [...ids, item.id],
            );
            return;
          }
          addEpisode(item);
        }}
        onTogglePlayed={() => {
          player.setEpisodePlayed(item.id, !played);
          notify(played ? "未再生に戻しました。" : "再生済みにしました。");
        }}
      />
    );
  }

  return (
    <main>
      <LibraryViews
        view={view}
        library={library}
        played={player.played}
        renderEpisode={renderEpisode}
        removeShow={(show) => setPendingAction({ kind: "show", show })}
        notify={notify}
      />
      {pendingAction && (
        <ConfirmDialog
          kind={pendingAction.kind}
          title={
            pendingAction.kind === "show"
              ? pendingAction.show.title
              : pendingAction.episode.title
          }
          onCancel={() => setPendingAction(undefined)}
          onConfirm={() => {
            confirmAction(pendingAction);
            setPendingAction(undefined);
          }}
        />
      )}
      <div
        role="status"
        aria-atomic="true"
        aria-label="操作結果"
        className="toast-region"
      >
        {toast && <p className="toast">{toast.message}</p>}
      </div>
      <Player
        player={player}
        shows={shows}
        expanded={playerExpanded}
        toggleDetails={() => setPlayerExpanded((expanded) => !expanded)}
        closeDetails={() => setPlayerExpanded(false)}
      />
      <div className="visually-hidden" role="status" aria-label="RSSの更新">
        {refreshing && "エピソードを取得中…"}
      </div>
      <nav aria-label="表示">
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "shows"}
          onClick={() => selectView("shows")}
        >
          {refreshing && view === "shows" ? (
            <span className="refresh-indicator" aria-hidden="true" />
          ) : (
            <Icon name="library" />
          )}
          番組
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "latest"}
          onClick={() => selectView("latest")}
        >
          {refreshing && view === "latest" ? (
            <span className="refresh-indicator" aria-hidden="true" />
          ) : (
            <Icon name="inbox" />
          )}
          新着
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "playlist"}
          onClick={() => selectView("playlist")}
        >
          <Icon name="queue" />
          プレイリスト
        </button>
      </nav>
    </main>
  );
}
