import { useCallback, useState } from "react";
import { findEpisode, type Show } from "./catalog";
import { Cover, downloadLabels, episodeDetails } from "./episode-presentation";
import { Icon } from "./icons";
import { formatTime } from "./playback-rules";
import { readVolume, writeVolume } from "./storage";
import type { usePlayback } from "./use-playback";

export function Player({
  player,
  shows,
}: {
  player: ReturnType<typeof usePlayback>;
  shows: Show[];
}) {
  const [volume, setVolume] = useState(readVolume);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [canAdjustVolume] = useState(() => {
    const media = new Audio();
    media.volume = 0.5;
    return media.volume === 0.5;
  });
  const {
    audio,
    audioSource,
    duration,
    episode,
    error,
    playing,
    position,
    seekTo,
    selectedDownload,
    selectedItem,
    skip,
    togglePlayback,
  } = player;
  const attachAudio = useCallback(
    (element: HTMLAudioElement | null) => {
      audio.current = element;
      if (element && canAdjustVolume) element.volume = volume;
    },
    [audio, canAdjustVolume, volume],
  );
  if (!episode) return null;
  const match = findEpisode(shows, episode.id);
  const activeShow = match?.show;
  const playerDetails = episodeDetails(
    match?.episode ?? episode,
    activeShow?.title,
    false,
  );
  const canSeek = Boolean(audioSource) && duration > 0 && !error;
  const canPlay = !error && (playing || selectedDownload?.status === "ready");
  return (
    <section className="player" aria-label="プレイヤー">
      <div className="player-heading">
        <Cover
          title={activeShow?.title ?? episode.title}
          url={activeShow?.artworkUrl}
        />
        <div>
          <h2>{episode.title}</h2>
          {playerDetails && <p>{playerDetails}</p>}
        </div>
      </div>
      {/* biome-ignore lint/a11y/useMediaCaption: RSS audio feeds may not provide captions. */}
      <audio
        ref={attachAudio}
        src={audioSource}
        preload="metadata"
        onLoadedMetadata={({ currentTarget }) =>
          player.loadMetadata(currentTarget)
        }
        onTimeUpdate={({ currentTarget }) =>
          player.remember(currentTarget.currentTime)
        }
        onSeeked={({ currentTarget }) =>
          player.remember(currentTarget.currentTime, true)
        }
        onPlay={player.play}
        onPause={({ currentTarget }) => player.pause(currentTarget)}
        onEnded={player.endPlayback}
        onError={({ currentTarget }) => player.mediaError(currentTarget)}
      />
      <input
        aria-label="再生位置"
        type="range"
        min={0}
        max={duration}
        step={0.1}
        value={position}
        disabled={!canSeek}
        onChange={(event) => seekTo(event.currentTarget.valueAsNumber)}
      />
      <div className="times">
        <span>{formatTime(position)}</span>
        <span>{formatTime(duration)}</span>
      </div>
      <div className="controls">
        <button
          className="skip"
          type="button"
          aria-label="10秒戻る"
          onClick={() => skip(-10)}
          disabled={!canSeek}
        >
          <Icon name="back" />
        </button>
        <button
          className="play"
          type="button"
          aria-label={playing ? "一時停止" : "再生"}
          onClick={togglePlayback}
          disabled={!canPlay}
        >
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <button
          className="skip"
          type="button"
          aria-label="10秒進む"
          onClick={() => skip(10)}
          disabled={!canSeek}
        >
          <Icon name="forward" />
        </button>
        <button
          className="volume"
          type="button"
          aria-label="音量調整"
          aria-expanded={volumeOpen}
          aria-controls="player-volume"
          onClick={() => setVolumeOpen(!volumeOpen)}
        >
          <Icon name="volume" />
        </button>
      </div>
      <div id="player-volume" hidden={!volumeOpen}>
        {canAdjustVolume ? (
          <input
            aria-label="音量"
            aria-valuetext={`${Math.round(volume * 100)}%`}
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(event) => {
              const next = event.currentTarget.valueAsNumber;
              setVolume(next);
              writeVolume(next);
            }}
          />
        ) : (
          <p className="playback-status">
            端末の音量ボタンで調整してください。
          </p>
        )}
      </div>
      {!audioSource && !error && (
        <p className="playback-status" role="status">
          {!selectedItem
            ? "プレイリストに追加すると、音声をダウンロードできます。"
            : selectedItem.downloadReleased
              ? "もう一度聴くには、プレイリストから削除して追加し直してください。"
              : selectedDownload?.status === "failed"
                ? downloadLabels.failed
                : downloadLabels.downloading}
        </p>
      )}
      {error && (
        <div className="error">
          <p role="alert">{error}</p>
          <button type="button" onClick={player.retryPlayback}>
            再試行
          </button>
        </div>
      )}
    </section>
  );
}
