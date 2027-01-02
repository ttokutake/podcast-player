import type { Chapter } from "./chapters";
import type { PlaybackState } from "./storage";

export type Episode = {
  id: string;
  title: string;
  audioUrl: string;
  publishedAt: number;
  episodeNumber?: number;
  chapters?: Chapter[] | string;
};
export type PlaylistEpisode = Episode & { downloadReleased?: boolean };

export type Show = {
  url: string;
  title: string;
  artworkUrl?: string;
  episodes: Episode[];
};

export function webUrl(value: string, base?: string) {
  const url = new URL(value, base);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("HTTPまたはHTTPSのURLを入力してください。");
  }
  url.hash = "";
  return url.href;
}

export function episodeId(feedUrl: string, guid: string) {
  return JSON.stringify([feedUrl, guid]);
}

export function episodeBelongsToShow(id: string, feedUrl: string) {
  return id.startsWith(`[${JSON.stringify(feedUrl)},`);
}

export function findEpisode(shows: Show[], id: string) {
  for (const show of shows) {
    const episode = show.episodes.find((item) => item.id === id);
    if (episode) return { episode, show };
  }
  return undefined;
}
export function newestEpisodes(shows: Show[], played: string[], now: number) {
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const completed = new Set(played);
  return shows
    .flatMap((show) =>
      show.episodes
        .filter(
          (episode, index) =>
            !completed.has(episode.id) &&
            (index < 4 ||
              (episode.publishedAt >= weekAgo && episode.publishedAt <= now)),
        )
        .map((episode) => ({ episode, show })),
    )
    .sort((a, b) => a.episode.publishedAt - b.episode.publishedAt);
}

export function subscriptionUrl(input: string, shows: Show[]) {
  let url: string;
  try {
    url = webUrl(input.trim());
  } catch {
    throw new Error("HTTPまたはHTTPSのRSSフィードURLを入力してください。");
  }
  if (shows.some((show) => show.url === url))
    throw new Error("この番組は登録済みです。");
  return url;
}

export function removeShowData(
  showUrl: string,
  data: { shows: Show[]; playlist: PlaylistEpisode[]; playback: PlaybackState },
) {
  // エピソードが RSS から消えた後も、ID にはフィードの URL が残る。
  const belongsToShow = (id: string) => episodeBelongsToShow(id, showUrl);
  const { shows, playlist, playback } = data;
  return {
    shows: shows.filter(({ url }) => url !== showUrl),
    playlist: playlist.filter(({ id }) => !belongsToShow(id)),
    playback: {
      episodeId: belongsToShow(playback.episodeId) ? "" : playback.episodeId,
      episodes: Object.fromEntries(
        Object.entries(playback.episodes).filter(([id]) => !belongsToShow(id)),
      ),
    },
  };
}

export function playlistEntry(item: Episode): PlaylistEpisode {
  const { id, title, audioUrl, publishedAt, episodeNumber, chapters } = item;
  return {
    id,
    title,
    audioUrl,
    publishedAt,
    episodeNumber,
    chapters,
    downloadReleased: false,
  };
}

export function movePlaylistEpisode(
  playlist: PlaylistEpisode[],
  id: string,
  targetId: string,
) {
  const from = playlist.findIndex((item) => item.id === id);
  const to = playlist.findIndex((item) => item.id === targetId);
  if (from < 0 || to < 0 || from === to) return playlist;
  const next = [...playlist];
  next.splice(from, 1);
  next.splice(to, 0, playlist[from]);
  return next;
}
