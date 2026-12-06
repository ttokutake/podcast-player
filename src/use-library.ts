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
  const [playlist, setPlaylist] = useState<PlaylistEpisode[]>(() =>
    readPlaylist().map((item) => ({
      ...item,
      downloadReleased: item.downloadReleased ?? true,
    })),
  );
  const [playlistError, setPlaylistError] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedError, setFeedError] = useState("");

  const lastRefresh = useRef(0);
  const feedOperation = useRef(false);

  function saveShows(next: Show[]) {
    setShows(next);
    return writeShows(next);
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
    setFeedError("");
    setBusy(true);
    const nextShows = [...shows];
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
      const added = nextShows.length - shows.length;
      if (added && !writeShows(nextShows)) {
        const message = "番組をブラウザに保存できませんでした。";
        setFeedError(message);
        return message;
      }
      if (added) setShows(nextShows);
      setFeedUrl(failed.join("\n"));
      setFeedError(errors.join(" "));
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
    const refreshedAt = Math.max(lastRefresh.current, readLastRefresh());
    if (
      feedOperation.current ||
      shows.length === 0 ||
      (now >= refreshedAt && now - refreshedAt < 60 * 60 * 1000)
    )
      return;
    feedOperation.current = true;
    setBusy(true);
    setFeedError("");
    try {
      const refreshed = await refreshSubscriptions(shows);
      const stored = saveShows(refreshed.shows);
      const errors = refreshed.failed.map(
        (show) =>
          `「${show.title}」を更新できませんでした。前回の一覧を表示しています。`,
      );
      if (!stored) errors.push("更新結果をブラウザに保存できませんでした。");
      setFeedError(errors.join(" "));
      lastRefresh.current = Date.now();
      writeLastRefresh(lastRefresh.current);
    } finally {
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
    const previous = { shows, playlist, playback };
    const next = removeShowData(show.url, previous);
    if (!persistLibraryRemoval(previous, next)) return undefined;
    setFeedError("");
    setPlaylistError("");
    setShows(next.shows);
    setPlaylist(next.playlist);
    return next;
  }

  return {
    shows,
    playlist,
    feedUrl,
    busy,
    feedError,
    playlistError,
    addShows,
    refreshShows,
    removeShow,
    setFeedUrl,
    savePlaylist,
  };
}
