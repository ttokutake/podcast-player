import { useRef, useState } from "react";
import {
  type PlaylistEpisode,
  removeShowData,
  type Show,
  subscriptionUrl,
} from "./catalog";
import { loadShow, refreshSubscriptions } from "./feeds";
import {
  persistLibraryRemoval,
  readLastRefresh,
  readPlaylist,
  readShows,
  writeLastRefresh,
  writePlaylist,
  writeShows,
} from "./library-storage";
import type { PlaybackState } from "./storage";

export function useLibrary() {
  const [shows, setShows] = useState(readShows);
  const currentShows = useRef(shows);
  const [playlist, setPlaylist] = useState(readPlaylist);
  const [playlistError, setPlaylistError] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<{
    message?: string;
    failed?: Set<string>;
  }>();

  const lastRefresh = useRef(0);
  const feedOperation = useRef(false);

  function updateShows(next: Show[]) {
    currentShows.current = next;
    setShows(next);
  }

  async function addShows() {
    if (feedOperation.current) return "";
    const urls = Array.from(
      new Set(
        feedUrl
          .split(/\r?\n/)
          .map((url) => url.trim())
          .filter(Boolean),
      ),
    );
    if (!urls.length) return "RSSフィードのURLを入力してください。";

    feedOperation.current = true;
    setFeedError(undefined);
    setBusy(true);
    const subscriptions = currentShows.current;
    const nextShows = [...subscriptions];
    const failed: string[] = [];
    const errors: string[] = [];
    try {
      for (const input of urls) {
        try {
          const requestedUrl = subscriptionUrl(input, nextShows);
          const show = await loadShow(requestedUrl);
          if (show.url !== requestedUrl) subscriptionUrl(show.url, nextShows);
          nextShows.push(show);
        } catch (cause) {
          failed.push(input);
          errors.push(
            cause instanceof Error && !(cause instanceof TypeError)
              ? cause.message
              : "フィードに接続できませんでした。URLを確認してください。",
          );
        }
      }
      const added = nextShows.length - subscriptions.length;
      if (added && !writeShows(nextShows)) {
        const message = "番組をブラウザに保存できませんでした。";
        setFeedError({ message });
        return message;
      }
      if (added) updateShows(nextShows);
      setFeedUrl(failed.join("\n"));
      if (errors.length) setFeedError({ message: errors.join(" ") });
      if (!added) return errors[0];
      if (failed.length)
        return `${added}件を追加し、${failed.length}件を追加できませんでした。`;
      return added === 1
        ? "番組を追加しました。"
        : `${added}件の番組を追加しました。`;
    } finally {
      feedOperation.current = false;
      setBusy(false);
    }
  }

  async function refreshShows() {
    const now = Date.now();
    const subscriptions = currentShows.current;
    const refreshedAt = Math.max(lastRefresh.current, readLastRefresh());
    if (
      feedOperation.current ||
      subscriptions.length === 0 ||
      (now >= refreshedAt && now - refreshedAt < 60 * 60 * 1000)
    )
      return;
    feedOperation.current = true;
    setBusy(true);
    setRefreshing(true);
    setFeedError(undefined);
    lastRefresh.current = now;
    writeLastRefresh(now);
    try {
      const refreshed = await refreshSubscriptions(subscriptions);
      // Another tab may change the shared library while the requests are pending.
      const storedShows = readShows(currentShows.current);
      const requested = new Map(subscriptions.map((show) => [show.url, show]));
      const results = new Map(refreshed.shows.map((show) => [show.url, show]));
      const subscribed = new Set(storedShows.map(({ url }) => url));
      const next = storedShows.map((show) => {
        const original = requested.get(show.url);
        return original && JSON.stringify(original) === JSON.stringify(show)
          ? (results.get(show.url) ?? show)
          : show;
      });
      updateShows(next);
      const stored = writeShows(next);
      const failed = new Set(
        refreshed.failed
          .map(({ url }) => url)
          .filter((url) => subscribed.has(url)),
      );
      if (failed.size || !stored) {
        setFeedError({
          failed,
          message: stored
            ? undefined
            : "更新結果をブラウザに保存できませんでした。",
        });
      }
    } finally {
      setRefreshing(false);
      feedOperation.current = false;
      setBusy(false);
    }
  }

  function savePlaylist(next: PlaylistEpisode[]) {
    if (!writePlaylist(next)) {
      setPlaylistError("プレイリストをブラウザに保存できませんでした。");
      return false;
    }
    setPlaylistError("");
    setPlaylist(next);
    return true;
  }

  function removeShow(show: Show, playback: PlaybackState) {
    const previous = { shows: currentShows.current, playlist, playback };
    const next = removeShowData(show.url, previous);
    if (!persistLibraryRemoval(previous, next)) return undefined;
    setFeedError(undefined);
    setPlaylistError("");
    updateShows(next.shows);
    setPlaylist(next.playlist);
    return next;
  }

  return {
    shows,
    playlist,
    feedUrl,
    busy,
    refreshing,
    feedError,
    playlistError,
    addShows,
    refreshShows,
    removeShow,
    setFeedUrl,
    savePlaylist,
  };
}
