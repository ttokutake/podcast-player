import { useState } from "react";
import type { Episode, Show } from "./catalog";
import { useEpisodeDownloads } from "./downloads";
import { EpisodeRow } from "./episode-row";
import { type LibraryView, LibraryViews } from "./library-views";
import { Player } from "./player";
import { useLibrary } from "./use-library";
import { usePlayback } from "./use-playback";

export function App() {
  const [view, setView] = useState<LibraryView>("shows");
  const library = useLibrary();
  const { busy, playlist, refreshShows, shows } = library;
  const downloads = useEpisodeDownloads(playlist);
  const player = usePlayback(
    shows,
    playlist,
    downloads,
    library.releaseDownload,
  );

  function removeShow(show: Show) {
    const next = library.removeShow(show, player.getSavedPlayback());
    if (!next) return;
    player.playlistChanged(next.playlist);
    player.showRemoved(show.url, next.playback);
  }

  function renderEpisode(item: Episode, details: string) {
    const queued = playlist.find(({ id }) => id === item.id);
    const selected = item.id === player.episode?.id;
    const played = player.played.includes(item.id);
    return (
      <EpisodeRow
        key={item.id}
        item={item}
        details={details}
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
        onSelect={() => player.selectEpisode(item, view === "playlist")}
        onPlaylistChange={() => {
          const next =
            view === "playlist"
              ? playlist.filter(({ id }) => id !== item.id)
              : [...playlist, { ...item, downloadReleased: false }];
          if (library.savePlaylist(next)) player.playlistChanged(next);
        }}
        onTogglePlayed={() => player.setEpisodePlayed(item.id, !played)}
      />
    );
  }

  return (
    <main>
      <header>
        <h1>Podcast Player</h1>
      </header>
      <LibraryViews
        view={view}
        library={library}
        played={player.played}
        renderEpisode={renderEpisode}
        removeShow={removeShow}
      />
      <Player player={player} shows={shows} />
      <nav aria-label="表示">
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "shows"}
          onClick={() => setView("shows")}
        >
          番組
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "latest"}
          onClick={() => {
            if (view === "latest") return;
            setView("latest");
            if (!busy) void refreshShows();
          }}
        >
          新着
        </button>
        <button
          type="button"
          className="toolbar-button"
          aria-pressed={view === "playlist"}
          onClick={() => setView("playlist")}
        >
          プレイリスト
        </button>
      </nav>
    </main>
  );
}
