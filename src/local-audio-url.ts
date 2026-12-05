export const localAudioRoute = "/__local-podcast-audio";
export const localAudioHeader = "x-podcast-local-audio";

export function markTonightAudioTarget(value: string) {
  try {
    const enclosure = new URL(value);
    if (
      enclosure.origin !== "https://anchor.fm" ||
      enclosure.username ||
      enclosure.password ||
      enclosure.search ||
      enclosure.hash
    ) {
      return undefined;
    }
    const match = /^\/s\/10c0ff8b8\/podcast\/play\/\d+\/([^/]+)$/.exec(
      enclosure.pathname,
    );
    if (!match) return undefined;
    const target = new URL(decodeURIComponent(match[1]));
    if (
      target.origin !== "https://d3ctxlq1ktw2nl.cloudfront.net" ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      !/^\/staging\/\d{4}-\d{1,2}-\d{1,2}\/[a-f\d-]+\.(mp3|m4a)$/i.test(
        target.pathname,
      )
    ) {
      return undefined;
    }
    return target;
  } catch {
    return undefined;
  }
}

export function isLoopback(hostname: string) {
  return ["127.0.0.1", "localhost", "[::1]"].includes(hostname);
}

export function audioDownloadUrl(value: string, hostname: string) {
  if (!isLoopback(hostname) || !markTonightAudioTarget(value)) return value;
  return `${localAudioRoute}?${new URLSearchParams({ url: value })}`;
}
