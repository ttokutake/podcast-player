export const audioRelayRoute = "/api/podcast-audio";
export const audioRelayHeader = "x-podcast-audio";
export const feedRelayRoute = "/api/podcast-feed";
export const feedSourceHeader = "x-podcast-feed-source";

export function relayRequest(body: { feed: string; url?: string }) {
  return {
    method: "POST",
    headers: {
      [audioRelayHeader]: "1",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  };
}

// A 200 response can still identify a missing prefix or suffix.
// An absent or ambiguous range alone cannot prove truncation.
export function hasPartialAudioRange(range: string | null | undefined) {
  if (!range) return false;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(range.trim());
  if (!match) return false;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isSafeInteger(end) || start > end) return false;
  if (match[3] === "*") return start > 0;
  const total = Number(match[3]);
  return (
    Number.isSafeInteger(total) && end < total && (start > 0 || end + 1 < total)
  );
}

// The relay sets this itself, only for a known, unencoded upstream body.
export const audioBytesHeader = "x-podcast-audio-bytes";

export function audioBytes(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return;
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

export function identityBytes(headers: Headers) {
  const encoding = headers.get("content-encoding");
  if (encoding !== null && encoding.toLowerCase() !== "identity") return;
  return audioBytes(headers.get("content-length"));
}
