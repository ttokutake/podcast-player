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

// ステータスが 200 でも、範囲情報から先頭や末尾の欠損が分かる場合がある。
// 範囲情報がない、または曖昧というだけでは欠損と断定できない。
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

// 配信元の本文が未エンコードでサイズが分かる場合だけ、中継側でこの値を設定する。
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
