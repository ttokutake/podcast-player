import { type ReactNode, useId, useRef, useState } from "react";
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

const showTitleOrder = new Intl.Collator("ja");

export function RefreshIndicator() {
  return <span className="refresh-indicator" aria-hidden="true" />;
}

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
  const sortedShows =
    view === "shows"
      ? [...shows].sort((a, b) => showTitleOrder.compare(a.title, b.title))
      : [];
  const latest =
    view === "latest" ? newestEpisodes(shows, played, Date.now()) : [];
  const failed = feedError?.failed;
  const allFailed = failed?.size === shows.length;
  let refreshMessage = "";
  if (failed?.size) {
    const hasList =
      view === "latest"
        ? latest.length > 0
        : shows.some((show) => show.episodes.length > 0);
    refreshMessage = allFailed
      ? "番組を更新できませんでした。"
      : `${failed.size}番組を更新できませんでした。`;
    if (allFailed && hasList) refreshMessage += "前回の一覧を表示しています。";
  }
  const notice = feedError && (
    <p role="alert" className={refreshMessage ? "refresh-notice" : undefined}>
      {refreshMessage}
      {feedError.message}
    </p>
  );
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
          {notice}
          {playlistError && <p role="alert">{playlistError}</p>}
          {sortedShows.map((show) => (
            <div className="show-card" key={show.url}>
              <ShowEpisodes
                show={show}
                failed={!allFailed && failed?.has(show.url)}
                renderEpisode={renderEpisode}
              />
              <ShowActions
                show={show}
                canRemove={!busy || refreshing}
                copyFeedUrl={copyFeedUrl}
                removeShow={removeShow}
              />
            </div>
          ))}
          {shows.length === 0 && (
            <p>
              {refreshing ? <RefreshIndicator /> : "登録番組はありません。"}
            </p>
          )}
        </section>
      ) : view === "latest" ? (
        <section
          className="latest-view"
          key="latest"
          aria-label="新着エピソード"
        >
          {notice}
          {playlistError && <p role="alert">{playlistError}</p>}
          {latest.length ? (
            <ul>
              {latest.map(({ episode: item, show }) =>
                renderEpisode(item, episodeDetails(item, show.title), show),
              )}
            </ul>
          ) : (
            <p>
              {refreshing ? (
                <RefreshIndicator />
              ) : shows.length ? (
                "未再生の新着エピソードはありません。"
              ) : (
                "番組を追加すると表示されます。"
              )}
            </p>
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
                  episodeDetails(
                    match?.episode ?? item,
                    match?.show.title ?? "現在の番組一覧にありません",
                  ),
                  match?.show,
                );
              })}
            </ol>
          ) : (
            <p>番組や新着から追加できます。</p>
          )}
        </section>
      )}
    </>
  );
}

function ShowActions({
  show,
  canRemove,
  copyFeedUrl,
  removeShow,
}: {
  show: Show;
  canRemove: boolean;
  copyFeedUrl: (url: string) => Promise<void>;
  removeShow: (show: Show) => void;
}) {
  const actionsId = useId();
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function closeActions() {
    actions.current?.hidePopover();
    trigger.current?.focus();
  }

  return (
    <>
      <button
        ref={trigger}
        className="show-actions-trigger episode-action"
        type="button"
        popoverTarget={actionsId}
        aria-label={`番組の操作: ${show.title}`}
      >
        <Icon name="more" />
      </button>
      <div id={actionsId} ref={actions} className="show-actions" popover="auto">
        <button
          type="button"
          aria-label={`RSSフィードのURLをコピー: ${show.title}`}
          onClick={() => {
            closeActions();
            void copyFeedUrl(show.url);
          }}
        >
          RSS URLをコピー
        </button>
        <button
          type="button"
          className="danger-action"
          aria-label={`番組を削除: ${show.title}`}
          disabled={!canRemove}
          onClick={() => {
            closeActions();
            removeShow(show);
          }}
        >
          番組を削除
        </button>
      </div>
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
      <button
        className="toolbar-button"
        type="submit"
        aria-label="登録"
        aria-busy={busy}
        disabled={busy}
      >
        {busy ? <RefreshIndicator /> : "登録"}
      </button>
    </form>
  );
}

function ShowEpisodes({
  show,
  failed,
  renderEpisode,
}: {
  show: Show;
  failed?: boolean;
  renderEpisode: (item: Episode, details: string, show?: Show) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const visibleEpisodes = showAll ? show.episodes : show.episodes.slice(0, 20);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="show-summary">
        <Cover title={show.title} url={show.artworkUrl} />
        <span>
          {show.title}
          {failed && <small>（更新失敗）</small>}
        </span>
      </summary>
      {open && (
        <div className="show-episodes">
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
        </div>
      )}
    </details>
  );
}
