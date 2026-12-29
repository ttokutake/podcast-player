import { useEffect, useEffectEvent, useRef, useState } from "react";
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
import { useNextAudio } from "./use-next-audio";

export function usePlayback(
  shows: Show[],
  playlist: PlaylistEpisode[],
  downloads: ReadonlyMap<string, Download>,
  savePlaylist: (next: PlaylistEpisode[]) => boolean,
  markCompleted: (id: string) => void,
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
  const markedWhileSelected = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [stopAtEnd, setStopAtEnd] = useState(false);
  const [preloading, setPreloading] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [audioSource, setAudioSource] = useState<string>();
  const selectedIndex = playlist.findIndex((item) => item.id === episode?.id);
  const selectedItem = selectedIndex < 0 ? undefined : playlist[selectedIndex];
  const selectedDownload = downloadFor(selectedItem);
  const upcoming =
    preloading && !stopAtEnd && selectedItem
      ? playlist[selectedIndex + 1]
      : undefined;
  const upcomingDownload = downloadFor(upcoming);
  const takeAudioSource = useNextAudio(
    upcoming?.id,
    upcomingDownload?.status === "ready" ? upcomingDownload.blob : undefined,
  );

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
    // The terminal timeupdate and pause precede ended, which saves completion.
    if (
      !episode ||
      loadedEpisode.current !== episode.id ||
      audio.current?.ended
    )
      return;
    setPosition(time);
    const state = current.current;
    const history = state.episodes[episode.id];
    // Switching away after a manual mark must not restore the cleared position.
    if (markedWhileSelected.current) return;
    if (!exact && Math.floor(history?.position ?? 0) === Math.floor(time))
      return;
    update({
      ...state,
      episodes: {
        ...state.episodes,
        [episode.id]: { position: time, played: history?.played ?? false },
      },
    });
  }

  function resetControls() {
    setPlaying(false);
    setPreloading(false);
    setDuration(0);
    setPosition(0);
    setError("");
  }

  function loadEpisode(item: Episode) {
    if (audio.current && duration > 0)
      remember(audio.current.currentTime, true);
    loadedEpisode.current = null;
    markedWhileSelected.current = false;
    const download = downloadFor(
      playlist.find((entry) => entry.id === item.id),
    );
    // Commit the new source within the click so play() can use the user gesture.
    flushSync(() => {
      setEpisode(item);
      setAudioSource(
        download?.status === "ready"
          ? takeAudioSource(item.id, download.blob)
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
    } else if (item.id !== episode?.id) {
      nextPlaylistIndex.current = null;
    }
    if (item.id === episode?.id)
      return fromPlaylist ? startCurrentPlayback() : undefined;
    setStopAtEnd(false);
    loadEpisode(item);
    update({ ...current.current, episodeId: item.id });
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
    const episodes = { ...state.episodes };
    delete episodes[id];
    closePlayer();
    update({ episodeId: "", episodes });
    return true;
  }

  function showRemoved(url: string, playback: PlaybackState) {
    replacePlayback(playback);
    if (episode && episodeBelongsToShow(episode.id, url)) closePlayer();
  }

  function closePlayer() {
    setStopAtEnd(false);
    loadedEpisode.current = null;
    nextPlaylistIndex.current = null;
    audio.current?.pause();
    setEpisode(undefined);
    setAudioSource(undefined);
    resetControls();
  }

  function setEpisodePlayed(id: string, played: boolean) {
    const state = current.current;
    if (id === episode?.id) markedWhileSelected.current = played;
    const episodes = { ...state.episodes };
    if (played) {
      episodes[id] = { position: 0, played: true };
    } else {
      delete episodes[id];
    }
    update({ ...state, episodes });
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
    nextPlaylistIndex.current ??= selectedIndex + 1;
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
      current.current.episodes[episode.id]?.position ?? 0,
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

  const saveCurrentPosition = useEffectEvent(() => {
    const media = audio.current;
    if (media && !media.paused && media.readyState > 0) {
      remember(media.currentTime, true);
    }
  });

  useEffect(() => {
    function saveWhenHidden() {
      if (document.visibilityState === "hidden") saveCurrentPosition();
    }
    const saveOnPageHide = () => saveCurrentPosition();
    document.addEventListener("visibilitychange", saveWhenHidden);
    window.addEventListener("pagehide", saveOnPageHide);
    return () => {
      document.removeEventListener("visibilitychange", saveWhenHidden);
      window.removeEventListener("pagehide", saveOnPageHide);
    };
  }, []);

  function pause(media: HTMLAudioElement) {
    // The terminal pause precedes ended. Keep the prepared source until handoff.
    if (!media.ended) setPreloading(false);
    setPlaying(false);
    if (media.readyState > 0) remember(media.currentTime, true);
  }

  function endPlayback() {
    if (!episode || loadedEpisode.current !== episode.id) return;
    // Do not save the outgoing track’s final time while loading the next one.
    loadedEpisode.current = null;
    const index = stopAtEnd ? null : nextPlaylistIndex.current;
    const next = index === null ? undefined : playlist[index];
    nextPlaylistIndex.current = index !== null && next ? index + 1 : null;
    if (next) {
      loadEpisode(next);
      // Request playback before synchronous writes. Never wait for play() to settle.
      void playAudio();
    } else {
      closePlayer();
    }
    update({
      episodeId: next?.id ?? "",
      episodes: {
        ...current.current.episodes,
        [episode.id]: { position: 0, played: true },
      },
    });
    if (selectedItem) {
      const remaining = playlist.filter(({ id }) => id !== episode.id);
      if (savePlaylist(remaining)) {
        markCompleted(episode.id);
        playlistChanged(remaining);
      }
    }
    return !next;
  }

  function mediaError(media: HTMLAudioElement) {
    if (!media.getAttribute("src")) return;
    setPlaying(false);
    setPreloading(false);
    setError("音声を読み込めませんでした。");
  }

  function unloadAudio() {
    loadedEpisode.current = null;
    setAudioSource(undefined);
    resetControls();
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
    played: Object.keys(saved.episodes).filter(
      (id) => saved.episodes[id].played,
    ),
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
    stopAtEnd,
    toggleStopAtEnd: () => setStopAtEnd((enabled) => !enabled),
    togglePlayback,
    startCurrentPlayback,
    seekTo,
    skip,
    loadMetadata,
    remember,
    play: () => {
      markedWhileSelected.current = false;
      setPlaying(true);
    },
    prepareNext: () => setPreloading(audio.current?.paused === false),
    pause,
    endPlayback,
    mediaError,
    retryPlayback,
    unloadAudio,
  };
}
