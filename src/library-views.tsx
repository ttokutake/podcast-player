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

  const { busy, feedError, playlist, playlistError, refreshShows, shows } =
    library;
  const latest =
    view === "latest" ? newestEpisodes(shows, played, Date.now()) : [];
  return (
    <>
      {view === "shows" ? (
        <section key="shows" aria-label="番組">
          <details className="feed-panel">
            <summary>
              <Icon name="plus" />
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
                  disabled={busy}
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
        <section
          className="latest"
          key="latest"
          aria-label="新着エピソード"
          aria-busy={busy}
        >
          <button
            type="button"
            className="toolbar-button"
            disabled={busy || shows.length === 0}
            onClick={async () => {
              notify("新着エピソードを更新しています。");
              const refreshed = await refreshShows();
              notify(
                refreshed
                  ? "新着エピソードを更新しました。"
                  : "一部の取得または保存に失敗しました。",
              );
            }}
          >
            <Icon name="refresh" />
            {busy ? "更新中…" : "更新"}
          </button>
          {feedError && <p role="alert">{feedError}</p>}
          {playlistError && <p role="alert">{playlistError}</p>}
          {latest.length ? (
            <ul>
              {latest.map(({ episode: item, show }) =>
                renderEpisode(item, episodeDetails(item, show.title), show),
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
  const [showFeedHistory, setShowFeedHistory] = useState(false);
  const {
    addShow,
    busy,
    candidates,
    feedHistory,
    feedUrl,
    removeFeedCandidate,
    setFeedUrl,
  } = library;
  const visibleFeeds =
    showFeedHistory && !feedUrl.trim() ? feedHistory : candidates;
  return (
    <form
      className="feed-form"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setShowFeedHistory(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setShowFeedHistory(false);
        if (!busy) {
          notify("番組を取得しています。");
          void addShow().then(notify);
        }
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
        onInvalid={() => notify("有効なRSSフィードのURLを入力してください。")}
        value={feedUrl}
        onFocus={() => setShowFeedHistory(true)}
        onClick={() => setShowFeedHistory(true)}
        onChange={(event) => setFeedUrl(event.currentTarget.value)}
      />
      {visibleFeeds.length > 0 && (
        <ul className="feed-candidates" aria-label="以前登録した番組">
          {visibleFeeds.map(({ title, url }) => (
            <li className="episode-row" key={url}>
              <button
                className="episode"
                type="button"
                disabled={busy}
                onClick={() => {
                  setFeedUrl(url);
                  setShowFeedHistory(false);
                  notify("RSSフィードのURLを入力しました。");
                }}
              >
                <strong>{title}</strong>
                <span>{url}</span>
              </button>
              <button
                className="episode-action"
                type="button"
                aria-label={`再登録候補を削除: ${title}`}
                disabled={busy}
                onClick={() =>
                  notify(
                    removeFeedCandidate(url)
                      ? "再登録候補を削除しました。"
                      : "再登録候補の削除をブラウザに保存できませんでした。",
                  )
                }
              >
                <Icon name="trash" />
              </button>
            </li>
          ))}
        </ul>
      )}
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
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="show-summary">
        <Cover title={show.title} url={show.artworkUrl} />
        <span>{show.title}</span>
      </summary>
      {open && (
        <ul>
          {show.episodes.map((item) =>
            renderEpisode(item, episodeDetails(item), show),
          )}
        </ul>
      )}
    </details>
  );
}
