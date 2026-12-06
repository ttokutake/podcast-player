import { useEffect, useState } from "react";
import type { Episode, Show } from "./catalog";
import { useEpisodeDownloads } from "./downloads";
import { EpisodeRow } from "./episode-row";
import { Icon } from "./icons";
import { type LibraryView, LibraryViews } from "./library-views";
import { Player } from "./player";
import { useLibrary } from "./use-library";
import { usePlayback } from "./use-playback";

export function App() {
  const library = useLibrary();
  const { busy, playlist, refreshShows, shows } = library;
  const [view, setView] = useState<LibraryView>(() =>
    shows.length ? "latest" : "shows",
  );
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [toast, setToast] = useState<{ message: string }>();
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function notify(message: string) {
    setToast({ message });
  }

  const downloads = useEpisodeDownloads(playlist);
  const player = usePlayback(
    shows,
    playlist,
    downloads,
    library.releaseDownload,
  );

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
        onSelect={async () => {
          const playback = player.selectEpisode(item, view === "playlist");
          if (!playback) {
            notify("エピソードを選択しました。");
            return;
          }
          const started = await playback;
          if (player.getSavedPlayback().episodeId !== item.id) return;
          notify(
            started
              ? "再生を開始しました。"
              : "再生できませんでした。音声のダウンロード状態を確認してください。",
          );
        }}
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
            if (saved) player.playlistChanged(next);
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
            if (!busy) void refreshShows();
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
