import { useEffect, useEffectEvent, useState } from "react";
import { type Episode, movePlaylistEpisode, type Show } from "./catalog";
import { requestDownloadPersistence, useEpisodeDownloads } from "./downloads";
import { EpisodeRow } from "./episode-row";
import { Icon } from "./icons";
import { readLibraryView, writeLibraryView } from "./library-storage";
import { LibraryViews } from "./library-views";
import { Player } from "./player";
import { useLibrary } from "./use-library";
import { usePlayback } from "./use-playback";

export function App() {
  const library = useLibrary();
  const { playlist, refreshShows, shows } = library;
  const [view, setView] = useState(
    () => readLibraryView() ?? (shows.length ? "latest" : "shows"),
  );
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [toast, setToast] = useState<{ message: string }>();
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const refreshLatest = useEffectEvent(() => {
    void refreshShows();
  });
  useEffect(() => {
    writeLibraryView(view);
    if (view === "latest") refreshLatest();
  }, [view]);

  function notify(message: string) {
    setToast({ message });
  }

  const downloads = useEpisodeDownloads(playlist);
  const player = usePlayback(shows, playlist, downloads, library.savePlaylist);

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

  function moveEpisode(id: string, targetId: string) {
    const next = movePlaylistEpisode(playlist, id, targetId);
    if (next === playlist) return;
    const saved = library.savePlaylist(next);
    if (saved) player.playlistReordered(next);
    notify(
      saved
        ? "プレイリストの順番を変更しました。"
        : "順番の変更を保存できませんでした。",
    );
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
        onSelect={() => void player.selectEpisode(item, view === "playlist")}
        onMove={
          view === "playlist" && playlist.length > 1
            ? (target) => moveEpisode(item.id, target)
            : undefined
        }
        onPlaylistChange={() => {
          const next =
            view === "playlist"
              ? playlist.filter(({ id }) => id !== item.id)
              : [...playlist, { ...item, downloadReleased: false }];
          const saved = library.savePlaylist(next);
          if (view === "playlist") {
            if (saved && player.playlistEpisodeRemoved(item.id, next)) {
              setPlayerExpanded(false);
            }
            notify(
              saved
                ? "プレイリストから削除しました。"
                : "プレイリストからの削除を保存できませんでした。",
            );
          } else {
            if (saved) {
              player.playlistChanged(next);
              requestDownloadPersistence();
            }
            notify(
              saved
                ? "プレイリストに追加しました。ダウンロードを開始します。"
                : "プレイリストへの追加を保存できませんでした。",
            );
          }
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
        removeShow={removeShow}
        notify={notify}
      />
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
      <nav aria-label="表示">
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "shows"}
          onClick={() => {
            setView("shows");
            setPlayerExpanded(false);
          }}
        >
          <Icon name="library" />
          番組
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "latest"}
          onClick={() => {
            setPlayerExpanded(false);
            if (view === "latest") return;
            setView("latest");
          }}
        >
          <Icon name="inbox" />
          新着
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "playlist"}
          onClick={() => {
            setView("playlist");
            setPlayerExpanded(false);
          }}
        >
          <Icon name="queue" />
          プレイリスト
        </button>
      </nav>
    </main>
  );
}
