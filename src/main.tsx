import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { clampPosition, readPlayback, speeds, writePlayback } from "./storage";
import "./style.css";

const episodes = [
  {
    id: "morning",
    title: "朝のサウンドチェック",
    description: "デモ音源 · 24秒",
  },
  {
    id: "evening",
    title: "夕方のサウンドチェック",
    description: "デモ音源 · 32秒",
  },
];

function formatTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function App() {
  const [saved, setSaved] = useState(readPlayback);
  const current = useRef(saved);
  const episode =
    episodes.find(({ id }) => id === saved.episodeId) ?? episodes[0];
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  function update(next: typeof saved) {
    current.current = next;
    setSaved(next);
    writePlayback(next);
  }

  function remember(time: number, exact = false) {
    setPosition(time);
    const state = current.current;
    if (
      !exact &&
      Math.floor(state.positions[episode.id] ?? 0) === Math.floor(time)
    )
      return;
    update({ ...state, positions: { ...state.positions, [episode.id]: time } });
  }

  function select(id: string) {
    if (id === episode.id) return;
    if (audio.current && duration > 0)
      remember(audio.current.currentTime, true);
    update({ ...current.current, episodeId: id });
    setPlaying(false);
    setDuration(0);
    setPosition(0);
    setError("");
  }

  async function togglePlayback() {
    const media = audio.current;
    if (!media) return;
    if (!media.paused) {
      media.pause();
      return;
    }
    try {
      await media.play();
    } catch {
      if (audio.current === media)
        setError("再生できませんでした。音声を読み込み直してください。");
    }
  }

  return (
    <main>
      <header>
        <h1>Podcast Player</h1>
      </header>
      <section aria-labelledby="episodes-title">
        <h2 id="episodes-title">エピソード</h2>
        <ul>
          {episodes.map((item) => (
            <li key={item.id}>
              <button
                className="episode"
                type="button"
                aria-pressed={item.id === episode.id}
                onClick={() => select(item.id)}
              >
                <strong>{item.title}</strong>
                <span>{item.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="player" aria-label="プレイヤー">
        <h2>{episode.title}</h2>
        <audio
          key={`${episode.id}:${attempt}`}
          ref={audio}
          src={`${import.meta.env.BASE_URL}audio/${episode.id}.wav`}
          preload="metadata"
          onLoadedMetadata={({ currentTarget: media }) => {
            const length = Number.isFinite(media.duration) ? media.duration : 0;
            const start = clampPosition(
              current.current.positions[episode.id] ?? 0,
              length,
            );
            media.playbackRate = current.current.speed;
            if (start > 0) media.currentTime = start;
            setDuration(length);
            setPosition(start);
          }}
          onTimeUpdate={({ currentTarget }) =>
            remember(currentTarget.currentTime)
          }
          onSeeked={({ currentTarget }) =>
            remember(currentTarget.currentTime, true)
          }
          onPlay={() => setPlaying(true)}
          onPause={({ currentTarget }) => {
            setPlaying(false);
            if (currentTarget.readyState > 0)
              remember(currentTarget.currentTime, true);
          }}
          onEnded={() => setPlaying(false)}
          onError={() => {
            setPlaying(false);
            setError("音声を読み込めませんでした。");
          }}
        >
          <track
            kind="captions"
            src={`${import.meta.env.BASE_URL}audio/${episode.id}.vtt`}
            srcLang="ja"
            label="日本語"
          />
        </audio>
        <input
          aria-label="再生位置"
          type="range"
          min={0}
          max={duration}
          step={0.1}
          value={position}
          disabled={duration <= 0 || Boolean(error)}
          onChange={(event) => {
            const media = audio.current;
            if (!media) return;
            media.currentTime = event.currentTarget.valueAsNumber;
            remember(media.currentTime, true);
          }}
        />
        <div className="times">
          <span>{formatTime(position)}</span>
          <span>{formatTime(duration)}</span>
        </div>
        <div className="controls">
          <button
            className="play"
            type="button"
            onClick={togglePlayback}
            disabled={Boolean(error)}
          >
            {playing ? "一時停止" : "再生"}
          </button>
          <label>
            再生速度
            <select
              value={saved.speed}
              onChange={(event) => {
                const speed = Number(event.currentTarget.value);
                if (audio.current) audio.current.playbackRate = speed;
                update({ ...current.current, speed });
              }}
            >
              {speeds.map((speed) => (
                <option value={speed} key={speed}>
                  {speed}×
                </option>
              ))}
            </select>
          </label>
        </div>
        {error && (
          <div className="error">
            <p role="alert">{error}</p>
            <button
              type="button"
              onClick={() => {
                setError("");
                setDuration(0);
                setAttempt((value) => value + 1);
              }}
            >
              再試行
            </button>
          </div>
        )}
      </section>
    </main>
  );
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
