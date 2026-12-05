import { type ReactNode, useState } from "react";
import {
  type Episode,
  findEpisode,
  newestEpisodes,
  type Show,
} from "./catalog";
import { Cover, episodeDetails } from "./episode-presentation";
import { Icon } from "./icons";
import type { useLibrary } from "./use-library";

export type LibraryView = "shows" | "latest" | "playlist";

export function LibraryViews({
  view,
  library,
  played,
  renderEpisode,
  removeShow,
}: {
  view: LibraryView;
  library: ReturnType<typeof useLibrary>;
  played: string[];
  renderEpisode: (item: Episode, details: string) => ReactNode;
  removeShow: (show: Show) => void;
}) {
  const [copyFeedback, setCopyFeedback] = useState<{
    url: string;
    message: string;
  }>();

  async function copyFeedUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyFeedback({ url, message: "RSSフィードのURLをコピーしました。" });
    } catch {
      setCopyFeedback({
        url,
        message: "RSSフィードのURLをコピーできませんでした。",
      });
    }
  }

  const {
    addShow,
    busy,
    candidates,
    feedError,
    feedUrl,
    playlist,
    playlistError,
    refreshShows,
    removeFeedCandidate,
    setFeedUrl,
    shows,
  } = library;
  const latest = view === "latest" ? newestEpisodes(shows, played) : [];
  return (
    <>
      {view === "shows" ? (
        <section key="shows" aria-labelledby="shows-title">
          <h2 id="shows-title">番組</h2>
          <form
            className="feed-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void addShow();
            }}
          >
            <label htmlFor="feed-url">RSSフィードのURL</label>
            <input
              id="feed-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={feedUrl}
              onChange={(event) => setFeedUrl(event.currentTarget.value)}
            />
            {candidates.length > 0 && (
              <ul className="feed-candidates" aria-label="以前登録した番組">
                {candidates.map(({ title, url }) => (
                  <li className="episode-row" key={url}>
                    <button
                      className="episode"
                      type="button"
                      disabled={busy}
                      onClick={() => setFeedUrl(url)}
                    >
                      <strong>{title}</strong>
                      <span>{url}</span>
                    </button>
                    <button
                      className="episode-action"
                      type="button"
                      aria-label={`再登録候補を削除: ${title}`}
                      disabled={busy}
                      onClick={() => removeFeedCandidate(url)}
                    >
                      <Icon name="trash" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button className="toolbar-button" type="submit" disabled={busy}>
              {busy ? "処理中…" : "番組を追加"}
            </button>
          </form>
          {feedError && <p role="alert">{feedError}</p>}
          {playlistError && <p role="alert">{playlistError}</p>}
          {shows.map((show) => (
            <div className="show-card" key={show.url}>
              <details>
                <summary className="show-summary">
                  <Cover title={show.title} url={show.artworkUrl} />
                  <span>{show.title}</span>
                </summary>
                <ul>
                  {show.episodes.map((item) =>
                    renderEpisode(item, episodeDetails(item)),
                  )}
                </ul>
              </details>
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
                  disabled={busy}
                  onClick={() => {
                    if (copyFeedback?.url === show.url)
                      setCopyFeedback(undefined);
                    removeShow(show);
                  }}
                >
                  <Icon name="trash" />
                </button>
              </div>
              <div role="status">
                {copyFeedback?.url === show.url && copyFeedback.message}
              </div>
            </div>
          ))}
          {shows.length === 0 && (
            <p>RSSフィードのURLを入力して番組を追加してください。</p>
          )}
        </section>
      ) : view === "latest" ? (
        <section
          className="latest"
          key="latest"
          aria-labelledby="latest-title"
          aria-busy={busy}
        >
          <h2 id="latest-title">新着エピソード</h2>
          <button
            type="button"
            className="toolbar-button"
            disabled={busy || shows.length === 0}
            onClick={() => void refreshShows()}
          >
            {busy ? "更新中…" : "更新"}
          </button>
          {feedError && <p role="alert">{feedError}</p>}
          {playlistError && <p role="alert">{playlistError}</p>}
          {latest.length ? (
            <ul>
              {latest.map(({ episode: item, showTitle }) =>
                renderEpisode(item, episodeDetails(item, showTitle)),
              )}
            </ul>
          ) : (
            !busy && (
              <p>
                {shows.length
                  ? "未再生の新着エピソードはありません。"
                  : "番組を追加すると新着エピソードが表示されます。"}
              </p>
            )
          )}
        </section>
      ) : (
        <section
          className="playlist"
          key="playlist"
          aria-labelledby="playlist-title"
        >
          <h2 id="playlist-title">プレイリスト</h2>
          {playlistError && <p role="alert">{playlistError}</p>}
          {playlist.length ? (
            <ol>
              {playlist.map((item) => {
                const match = findEpisode(shows, item.id);
                return renderEpisode(
                  item,
                  episodeDetails(match?.episode ?? item, match?.show.title),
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
