import { useEffect, useState } from "react";
import type { PlaylistEpisode, Show } from "./catalog";
import { createDownloadManager, type Download } from "./download-manager";

export function useEpisodeDownloads(
  playlist: PlaylistEpisode[],
  shows: Show[],
) {
  const [downloads, setDownloads] = useState(new Map<string, Download>());
  const [sync] = useState(() =>
    createDownloadManager((id, download) => {
      setDownloads((previous) => {
        if (!download && !previous.has(id)) return previous;
        const next = new Map(previous);
        if (download) next.set(id, download);
        else next.delete(id);
        return next;
      });
    }),
  );

  useEffect(() => {
    void sync(playlist, shows);
  }, [playlist, shows, sync]);
  return {
    downloads,
    markCompleted: sync.markCompleted,
    canReuse: sync.canReuse,
    redownload: sync.redownload,
  };
}

let persistenceRequested = false;

export function requestDownloadPersistence() {
  if (persistenceRequested || !navigator.storage?.persist) return;
  persistenceRequested = true;
  void navigator.storage.persist().catch(() => {});
}
