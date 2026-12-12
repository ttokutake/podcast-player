import { type ReactNode, useState } from "react";
import {
  type Episode,
  findEpisode,
  newestEpisodes,
  type Show,
} from "./catalog";
import { Cover, episodeDetails } from "./episode-presentation";
import { Icon } from "./icons";
import type { LibraryView } from "./library-storage";
import type { useLibrary } from "./use-library";

export function LibraryViews({
  view,
  library,
  played,
  renderEpisode,
  removeShow,
  notify,
}: {
  view: LibraryView;
  library: ReturnType<typeof useLibrary>;
  played: string[];
  renderEpisode: (item: Episode, details: string, show?: Show) => ReactNode;
  removeShow: (show: Show) => void;
  notify: (message: string) => void;
}) {
  async function copyFeedUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      notify("RSSフィードのURLをコピーしました。");
    } catch {
      notify("RSSフィードのURLをコピーできませんでした。");
    }
  }

  const { busy, feedError, playlist, playlistError, refreshing, shows } =
    library;
  const latest =
    view === "latest" ? newestEpisodes(shows, played, Date.now()) : [];
  return (
    <>
      {view === "shows" ? (
        <section key="shows" aria-label="番組">
          <details className="feed-panel">
            <summary>
              <span className="cover" aria-hidden="true">
                <Icon name="plus" />
              </span>
              番組を追加
            </summary>
            <FeedForm library={library} notify={notify} />
          </details>
          {feedError && <p role="alert">{feedError}</p>}
          {playlistError && <p role="alert">{playlistError}</p>}
          {shows.map((show) => (
            <div className="show-card" key={show.url}>
              <ShowEpisodes show={show} renderEpisode={renderEpisode} />
              <div className="show-actions">
                <button
                  className="episode-action"
                  type="button"
                  aria-label={`RSSフィードのURLをコピー: ${show.title}`}
                  title="RSSフィードのURLをコピー"
                  onClick={() => void copyFeedUrl(show.url)}
                >
                  <Icon name="copy" />
                </button>
                <button
                  className="episode-action"
                  type="button"
                  aria-label={`番組を削除: ${show.title}`}
                  disabled={busy && !refreshing}
                  onClick={() => removeShow(show)}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </div>
          ))}
          {shows.length === 0 && (
            <p>RSSフィードのURLを入力して番組を追加してください。</p>
          )}
        </section>
      ) : view === "latest" ? (
        <section key="latest" aria-label="新着エピソード">
          <div role="status">
            {refreshing && <p>新着エピソードを更新しています…</p>}
          </div>
          {feedError && <p role="alert">{feedError}</p>}
          {playlistError && <p role="alert">{playlistError}</p>}
          {latest.length ? (
            <ul>
              {latest.map(({ episode: item, show }) =>
                renderEpisode(item, episodeDetails(item, show.title), show),
              )}
            </ul>
          ) : (
            !refreshing && (
              <p>
                {shows.length
                  ? "未再生の新着エピソードはありません。"
                  : "番組を追加すると新着エピソードが表示されます。"}
              </p>
            )
          )}
        </section>
      ) : (
        <section className="playlist" key="playlist" aria-label="プレイリスト">
          {playlistError && <p role="alert">{playlistError}</p>}
          {playlist.length ? (
            <ol>
              {playlist.map((item) => {
                const match = findEpisode(shows, item.id);
                return renderEpisode(
                  item,
                  episodeDetails(match?.episode ?? item, match?.show.title),
                  match?.show,
                );
              })}
            </ol>
          ) : (
            <p>番組や新着からエピソードを追加できます。</p>
          )}
        </section>
      )}
    </>
  );
}

function FeedForm({
  library,
  notify,
}: {
  library: ReturnType<typeof useLibrary>;
  notify: (message: string) => void;
}) {
  const { addShows, busy, feedUrl, setFeedUrl } = library;
  return (
    <form
      className="feed-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) {
          notify("番組を取得しています。");
          void addShows().then((message) => {
            if (message) notify(message);
          });
        }
      }}
    >
      <label htmlFor="feed-url">RSSフィードのURL</label>
      <textarea
        id="feed-url"
        rows={3}
        placeholder="1行に1つのURL"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        value={feedUrl}
        onChange={(event) => setFeedUrl(event.currentTarget.value)}
      />
      <button className="toolbar-button" type="submit" disabled={busy}>
        {busy ? "処理中…" : "登録"}
      </button>
    </form>
  );
}

function ShowEpisodes({
  show,
  renderEpisode,
}: {
  show: Show;
  renderEpisode: (item: Episode, details: string, show?: Show) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const visibleEpisodes = showAll ? show.episodes : show.episodes.slice(0, 20);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="show-summary">
        <Cover title={show.title} url={show.artworkUrl} />
        <span>{show.title}</span>
      </summary>
      {open && (
        <>
          <ul>
            {visibleEpisodes.map((item) =>
              renderEpisode(item, episodeDetails(item), show),
            )}
          </ul>
          {!showAll && show.episodes.length > 20 && (
            <button
              className="toolbar-button show-all"
              type="button"
              onClick={() => setShowAll(true)}
            >
              すべて表示
            </button>
          )}
        </>
      )}
    </details>
  );
}
