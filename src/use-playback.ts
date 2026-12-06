import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  type Episode,
  episodeBelongsToShow,
  findEpisode,
  type PlaylistEpisode,
  type Show,
} from "./catalog";
import type { Download } from "./download-manager";
import { clampPosition, nextIndexAfterRemoval } from "./playback-rules";
import { type PlaybackState, readPlayback, writePlayback } from "./storage";

export function usePlayback(
  shows: Show[],
  playlist: PlaylistEpisode[],
  downloads: ReadonlyMap<string, Download>,
  savePlaylist: (next: PlaylistEpisode[]) => boolean,
) {
  const [saved, setSaved] = useState(readPlayback);
  const current = useRef(saved);
  const [episode, setEpisode] = useState(
    () =>
      findEpisode(shows, saved.episodeId)?.episode ??
      playlist.find(({ id }) => id === saved.episodeId),
  );
  const audio = useRef<HTMLAudioElement>(null);
  const loadedEpisode = useRef<string | null>(null);
  const nextPlaylistIndex = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [audioSource, setAudioSource] = useState<string>();
  const selectedItem = playlist.find((item) => item.id === episode?.id);
  const selectedDownload = downloadFor(selectedItem);

  function downloadFor(item: PlaylistEpisode | undefined) {
    if (item && !item.downloadReleased) return downloads.get(item.id);
  }

  useEffect(() => {
    if (!audioSource && selectedDownload?.status === "ready") {
      setAudioSource(URL.createObjectURL(selectedDownload.blob));
    }
  }, [audioSource, selectedDownload]);

  useEffect(() => {
    if (audioSource) return () => URL.revokeObjectURL(audioSource);
  }, [audioSource]);

  function replacePlayback(next: PlaybackState) {
    current.current = next;
    setSaved(next);
  }

  function update(next: PlaybackState) {
    replacePlayback(next);
    writePlayback(next);
  }

  function remember(time: number, exact = false) {
    if (!episode || loadedEpisode.current !== episode.id) return;
    setPosition(time);
    const state = current.current;
    if (state.played.includes(episode.id)) return;
    if (
      !exact &&
      Math.floor(state.positions[episode.id] ?? 0) === Math.floor(time)
    )
      return;
    update({ ...state, positions: { ...state.positions, [episode.id]: time } });
  }

  function resetControls() {
    setPlaying(false);
    setDuration(0);
    setPosition(0);
    setError("");
  }

  function loadEpisode(item: Episode) {
    if (item.id === episode?.id) return;
    if (audio.current && duration > 0)
      remember(audio.current.currentTime, true);
    loadedEpisode.current = null;
    const download = downloadFor(
      playlist.find((entry) => entry.id === item.id),
    );
    // Commit the new source within the click so play() can use the user gesture.
    flushSync(() => {
      update({ ...current.current, episodeId: item.id });
      setEpisode(item);
      setAudioSource(
        download?.status === "ready"
          ? URL.createObjectURL(download.blob)
          : undefined,
      );
      resetControls();
    });
    audio.current?.load();
  }

  function selectEpisode(item: Episode, fromPlaylist: boolean) {
    if (fromPlaylist) {
      nextPlaylistIndex.current =
        playlist.findIndex(({ id }) => id === item.id) + 1;
      if (item.id === episode?.id) return startCurrentPlayback();
    } else if (item.id !== episode?.id) {
      nextPlaylistIndex.current = null;
    }
    loadEpisode(item);
    if (fromPlaylist) return playAudio();
  }

  function playlistChanged(next: PlaylistEpisode[]) {
    nextPlaylistIndex.current = nextIndexAfterRemoval(
      playlist,
      next,
      nextPlaylistIndex.current,
    );
  }

  function playlistReordered(next: PlaylistEpisode[]) {
    if (nextPlaylistIndex.current === null) return;
    const index = next.findIndex(({ id }) => id === episode?.id);
    nextPlaylistIndex.current = index < 0 ? null : index + 1;
  }

  function playlistEpisodeRemoved(id: string, next: PlaylistEpisode[]) {
    if (episode?.id !== id) {
      playlistChanged(next);
      return false;
    }

    const state = current.current;
    const positions = { ...state.positions };
    delete positions[id];
    closePlayer();
    update({
      episodeId: "",
      positions,
      played: state.played.filter((playedId) => playedId !== id),
    });
    return true;
  }

  function showRemoved(url: string, playback: PlaybackState) {
    replacePlayback(playback);
    if (episode && episodeBelongsToShow(episode.id, url)) closePlayer();
  }

  function closePlayer() {
    loadedEpisode.current = null;
    nextPlaylistIndex.current = null;
    audio.current?.pause();
    setEpisode(undefined);
    setAudioSource(undefined);
    resetControls();
  }

  function setEpisodePlayed(id: string, played: boolean) {
    const state = current.current;
    const alreadyPlayed = state.played.includes(id);
    if (
      alreadyPlayed === played &&
      (!played || !Object.hasOwn(state.positions, id))
    )
      return;
    const positions = { ...state.positions };
    if (played) delete positions[id];
    update({
      ...state,
      positions,
      played: played
        ? alreadyPlayed
          ? state.played
          : [...state.played, id]
        : state.played.filter((item) => item !== id),
    });
  }

  async function playAudio() {
    const media = audio.current;
    if (!media?.getAttribute("src")) return false;
    try {
      await media.play();
      return audio.current === media;
    } catch (cause) {
      if (
        audio.current === media &&
        !(
          cause instanceof DOMException &&
          ["AbortError", "NotAllowedError"].includes(cause.name)
        )
      ) {
        setError("再生できませんでした。音声を読み込み直してください。");
      }
      return false;
    }
  }

  async function startCurrentPlayback() {
    if (!selectedItem || selectedDownload?.status !== "ready") return false;
    nextPlaylistIndex.current ??= playlist.indexOf(selectedItem) + 1;
    if (!audioSource) {
      flushSync(() => {
        setAudioSource(URL.createObjectURL(selectedDownload.blob));
        setError("");
      });
      audio.current?.load();
    }
    return playAudio();
  }

  function togglePlayback() {
    const media = audio.current;
    if (!media) return;
    if (media.paused) void startCurrentPlayback();
    else media.pause();
  }

  function seekTo(time: number) {
    const media = audio.current;
    if (!media || duration <= 0) return;
    media.currentTime = clampPosition(time, duration);
    remember(media.currentTime, true);
  }

  function skip(seconds: number) {
    const media = audio.current;
    if (media) seekTo(media.currentTime + seconds);
  }

  function loadMetadata(media: HTMLAudioElement) {
    if (!episode) return;
    const length = Number.isFinite(media.duration) ? media.duration : 0;
    const savedPosition = clampPosition(
      current.current.positions[episode.id] ?? 0,
      length,
    );
    const start =
      nextPlaylistIndex.current !== null && savedPosition === length
        ? 0
        : savedPosition;
    loadedEpisode.current = episode.id;
    if (start > 0) media.currentTime = start;
    setDuration(length);
    setPosition(start);
  }

  function pause(media: HTMLAudioElement) {
    setPlaying(false);
    if (media.readyState > 0) remember(media.currentTime, true);
  }

  function endPlayback() {
    if (!episode || loadedEpisode.current !== episode.id) return;
    setPlaying(false);
    setEpisodePlayed(episode.id, true);
    const index = nextPlaylistIndex.current;
    const next = index === null ? undefined : playlist[index];
    nextPlaylistIndex.current = index !== null && next ? index + 1 : null;
    if (selectedItem) {
      const remaining = playlist.filter(({ id }) => id !== episode.id);
      if (savePlaylist(remaining)) playlistChanged(remaining);
    }
    if (next) {
      loadEpisode(next);
      void playAudio();
      return false;
    }
    closePlayer();
    update({ ...current.current, episodeId: "" });
    return true;
  }

  function mediaError(media: HTMLAudioElement) {
    if (!media.getAttribute("src")) return;
    setPlaying(false);
    setError("音声を読み込めませんでした。");
  }

  function retryPlayback() {
    setError("");
    setDuration(0);
    loadedEpisode.current = null;
    audio.current?.load();
  }

  return {
    audio,
    audioSource,
    duration,
    episode,
    error,
    played: saved.played,
    playing,
    position,
    selectedItem,
    selectedDownload,
    getSavedPlayback: () => current.current,
    selectEpisode,
    setEpisodePlayed,
    playlistChanged,
    playlistEpisodeRemoved,
    playlistReordered,
    showRemoved,
    togglePlayback,
    seekTo,
    skip,
    loadMetadata,
    remember,
    play: () => setPlaying(true),
    pause,
    endPlayback,
    mediaError,
    retryPlayback,
  };
}
