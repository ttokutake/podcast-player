import { useState } from "react";
import {
  type PlaylistEpisode,
  removeShowData,
  type Show,
  subscriptionUrl,
  suggestFeeds,
} from "./catalog";
import { loadShow, refreshSubscriptions } from "./feeds";
import {
  persistLibraryRemoval,
  readFeedHistory,
  readPlaylist,
  readShows,
  writeFeedHistory,
  writePlaylist,
  writeShows,
} from "./library-storage";
import type { PlaybackState } from "./storage";

export function useLibrary() {
  const [shows, setShows] = useState(readShows);
  const [feedHistory, setFeedHistory] = useState(readFeedHistory);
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

  const candidates = suggestFeeds(feedHistory, shows, feedUrl);

  function saveShows(next: Show[]) {
    setShows(next);
    return writeShows(next);
  }

  function rememberShow({ title, url }: Show) {
    const next = [
      { title, url },
      ...feedHistory.filter((entry) => entry.url !== url),
    ];
    setFeedHistory(next);
    writeFeedHistory(next);
  }

  function removeFeedCandidate(url: string) {
    const next = feedHistory.filter((entry) => entry.url !== url);
    if (!writeFeedHistory(next)) return false;
    setFeedError("");
    setFeedHistory(next);
    return true;
  }

  async function addShow() {
    setFeedError("");
    setBusy(true);
    try {
      const requestedUrl = subscriptionUrl(feedUrl, shows);
      const show = await loadShow(requestedUrl);
      if (show.url !== requestedUrl) subscriptionUrl(show.url, shows);
      rememberShow(show);
      const stored = saveShows([...shows, show]);
      const message = stored
        ? "番組を追加しました。"
        : "番組をブラウザに保存できませんでした。";
      if (!stored) setFeedError(message);
      setFeedUrl("");
      return message;
    } catch (cause) {
      const message =
        cause instanceof Error && !(cause instanceof TypeError)
          ? cause.message
          : "フィードに接続できませんでした。URLを確認してください。";
      setFeedError(message);
      return message;
    } finally {
      setBusy(false);
    }
  }

  async function refreshShows() {
    if (shows.length === 0) return;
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
      return errors.length === 0;
    } finally {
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

  function releaseDownload(id: string) {
    savePlaylist(
      playlist.map((item) =>
        item.id === id ? { ...item, downloadReleased: true } : item,
      ),
    );
  }

  function removeShow(show: Show, playback: PlaybackState) {
    const previous = { shows, playlist, playback };
    const next = removeShowData(show.url, previous);
    if (!persistLibraryRemoval(previous, next)) return undefined;
    setFeedError("");
    setPlaylistError("");
    setShows(next.shows);
    setPlaylist(next.playlist);
    rememberShow(show);
    return next;
  }

  return {
    shows,
    playlist,
    feedUrl,
    feedHistory,
    busy,
    feedError,
    playlistError,
    candidates,
    addShow,
    refreshShows,
    removeShow,
    removeFeedCandidate,
    setFeedUrl,
    savePlaylist,
    releaseDownload,
  };
}
