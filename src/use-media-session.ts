import { useEffect, useEffectEvent } from "react";

export function useMediaSession({
  title,
  showTitle,
  audioSource,
  playing,
  start,
  pause,
  skip,
}: {
  title?: string;
  showTitle?: string;
  audioSource?: string;
  playing: boolean;
  start: () => Promise<boolean>;
  pause: () => void;
  skip: (seconds: number) => void;
}) {
  const playFromDevice = useEffectEvent(() => void start());
  const pauseFromDevice = useEffectEvent(pause);
  const skipFromDevice = useEffectEvent((seconds: number) => skip(seconds));

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !title || !audioSource) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => playFromDevice()],
      ["pause", () => pauseFromDevice()],
      ["seekbackward", ({ seekOffset }) => skipFromDevice(-(seekOffset ?? 10))],
      ["seekforward", ({ seekOffset }) => skipFromDevice(seekOffset ?? 10)],
    ];
    if (typeof MediaMetadata !== "undefined")
      session.metadata = new MediaMetadata({ title, artist: showTitle });
    const registered: MediaSessionAction[] = [];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
        registered.push(action);
      } catch {
        // Some browsers expose only a subset of media actions.
      }
    }
    return () => {
      for (const action of registered) session.setActionHandler(action, null);
      session.metadata = null;
      session.playbackState = "none";
    };
  }, [title, showTitle, audioSource]);

  useEffect(() => {
    if (navigator.mediaSession && audioSource)
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing, audioSource]);
}
