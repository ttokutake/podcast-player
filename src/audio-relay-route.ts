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
