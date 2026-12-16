import { type RefObject, useEffect, useState } from "react";

const key = "podcast-player:temporary-audio-check";
const eventNames = ["playing", "pause", "waiting", "stalled", "ended", "error"];

export function PlaybackCheck({
  audio,
}: {
  audio: RefObject<HTMLAudioElement | null>;
}) {
  const [lines, setLines] = useState<string[]>([]);

  useEffect(() => {
    const media = audio.current;
    if (!media) return;

    let history: string[] = [];
    try {
      history = (sessionStorage.getItem(key) ?? "")
        .split("\n")
        .filter(Boolean)
        .slice(-16);
    } catch {
      // Diagnostics must not interfere with playback if storage is unavailable.
    }

    function record(event: Event) {
      if (!media) return;
      const { paused, currentTime, readyState, error } = media;
      const time = Math.floor(currentTime);
      const position = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}`;
      history = [
        ...history,
        `${event.type} ${document.visibilityState} ${position} ${paused ? "paused" : "active"} ready=${readyState}${error ? ` error=${error.code}` : ""}`,
      ].slice(-16);
      try {
        sessionStorage.setItem(key, history.join("\n"));
      } catch {
        // The in-memory display still works.
      }
      setLines(history);
    }

    record(new Event("start"));
    for (const name of eventNames) media.addEventListener(name, record);
    for (const name of ["visibilitychange", "freeze", "resume"])
      document.addEventListener(name, record);
    for (const name of ["pagehide", "pageshow"])
      window.addEventListener(name, record);
    return () => {
      for (const name of eventNames) media.removeEventListener(name, record);
      for (const name of ["visibilitychange", "freeze", "resume"])
        document.removeEventListener(name, record);
      for (const name of ["pagehide", "pageshow"])
        window.removeEventListener(name, record);
    };
  }, [audio]);

  return (
    <details>
      <summary>一時診断：再生位置と状態</summary>
      <pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>
        {lines.join("\n")}
      </pre>
    </details>
  );
}
