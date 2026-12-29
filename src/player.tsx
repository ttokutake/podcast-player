import { useEffect, useRef } from "react";
import { findEpisode, type Show } from "./catalog";
import { ChapterBar } from "./chapter-bar";
import { Cover, downloadLabels, episodeDetails } from "./episode-presentation";
import { Icon } from "./icons";
import { formatTime } from "./playback-rules";
import { useMediaSession } from "./use-media-session";
import type { usePlayback } from "./use-playback";

const titleScrollSpeed = 30;
const titleScrollPause = 1500;

function PlayerTitle({
  title,
  expanded,
}: {
  title: string;
  expanded: boolean;
}) {
  const viewport = useRef<HTMLSpanElement>(null);
  const track = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const frame = viewport.current;
    const text = track.current;
    if (expanded || !frame || !text) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let animation: Animation | undefined;
    let previousDistance = 0;

    function measure() {
      if (!frame || !text) return;
      const distance = motion.matches
        ? 0
        : Math.max(
            0,
            text.getBoundingClientRect().width -
              frame.getBoundingClientRect().width,
          );
      if (distance === previousDistance) return;
      previousDistance = distance;
      animation?.cancel();
      if (!distance) return;

      const duration =
        (distance / titleScrollSpeed) * 1000 + 2 * titleScrollPause;
      const pause = titleScrollPause / duration;
      const end = `translateX(-${distance}px)`;
      animation = text.animate(
        [
          { transform: "translateX(0)", offset: 0 },
          { transform: "translateX(0)", offset: pause },
          { transform: end, offset: 1 - pause },
          { transform: end, offset: 1 },
        ],
        { duration, iterations: Infinity },
      );
    }

    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(text);
    motion.addEventListener("change", measure);
    measure();
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", measure);
      animation?.cancel();
    };
  }, [expanded]);

  return (
    <span className="player-title" ref={viewport}>
      <span className="player-title-text" ref={track}>
        {title}
      </span>
    </span>
  );
}

export function Player({
  player,
  shows,
  expanded,
  toggleDetails,
  closeDetails,
}: {
  player: ReturnType<typeof usePlayback>;
  shows: Show[];
  expanded: boolean;
  toggleDetails: () => void;
  closeDetails: () => void;
}) {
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
  const match = episode && findEpisode(shows, episode.id);
  const title = episode?.title;
  const showTitle = match ? match.show.title : undefined;
  useMediaSession({
    title,
    showTitle,
    audioSource,
    playing,
    start: player.startCurrentPlayback,
    pause: () => audio.current?.pause(),
    skip,
  });

  if (!episode) return null;
  const activeShow = match?.show;
  const playerDetails = episodeDetails(
    match?.episode ?? episode,
    activeShow?.title,
    false,
  );
  const chapters = (match?.episode ?? episode).chapters;
  const canSeek = Boolean(audioSource) && duration > 0 && !error;
  const canPlay = !error && (playing || selectedDownload?.status === "ready");
  return (
    <section
      className="player"
      aria-label="プレイヤー"
      data-expanded={expanded || undefined}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: RSS audio feeds may not provide captions. */}
      <audio
        ref={audio}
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
        onPlaying={player.prepareNext}
        onPause={({ currentTarget }) => player.pause(currentTarget)}
        onEnded={() => {
          if (player.endPlayback()) closeDetails();
        }}
        onError={({ currentTarget }) => player.mediaError(currentTarget)}
      />
      <div className="mini-progress" aria-hidden="true">
        <span
          style={{
            inlineSize: duration > 0 ? `${(position / duration) * 100}%` : "0%",
          }}
        />
      </div>
      <div className="player-bar">
        <div className="player-heading">
          {!expanded && (
            <Cover
              title={activeShow?.title ?? episode.title}
              url={activeShow?.artworkUrl}
            />
          )}
          <div className="player-track">
            <h2>
              <button
                className="player-detail-toggle"
                type="button"
                aria-expanded={expanded}
                aria-controls="player-details"
                onClick={toggleDetails}
              >
                <PlayerTitle
                  key={episode.id}
                  title={episode.title}
                  expanded={expanded}
                />
                <Icon name="chevron" />
              </button>
            </h2>
            {playerDetails && <p>{playerDetails}</p>}
          </div>
        </div>
        <div id="player-details" className="player-details" hidden={!expanded}>
          {expanded && (
            <Cover
              title={activeShow?.title ?? episode.title}
              url={activeShow?.artworkUrl}
            />
          )}
          {expanded && canSeek && chapters && (
            <ChapterBar
              key={JSON.stringify([
                episode.id,
                typeof chapters === "string" ? chapters : null,
              ])}
              source={chapters}
              position={position}
              duration={duration}
              seekTo={seekTo}
            />
          )}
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
            hidden={!expanded}
            aria-label="10秒進む"
            onClick={() => skip(10)}
            disabled={!canSeek}
          >
            <Icon name="forward" />
          </button>
          <button
            className="stop-at-end"
            type="button"
            hidden={!expanded}
            aria-label="エピソード終了時停止"
            aria-pressed={player.stopAtEnd}
            onClick={player.toggleStopAtEnd}
          >
            終了時停止
            <span aria-hidden="true">{player.stopAtEnd ? "ON" : "OFF"}</span>
          </button>
        </div>
      </div>
      {!audioSource && !error && expanded && (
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
            保存音声を読み直す
          </button>
        </div>
      )}
    </section>
  );
}
