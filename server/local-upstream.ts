import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { BlockList } from "node:net";
import { relayDestination } from "./relay-destination.ts";

const blockedAddresses = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blockedAddresses.addSubnet(address, prefix);
}

export function isBlockedIPv4(address: string) {
  return blockedAddresses.check(address);
}

export async function fetchPublic(
  url: URL,
  ownHost: string,
  signal: AbortSignal,
) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    signal.throwIfAborted();
    const addresses = await lookup(url.hostname, { family: 4, all: true });
    signal.throwIfAborted();
    const publicAddress = addresses.find(
      ({ address }) => !blockedAddresses.check(address),
    );
    if (!publicAddress) throw new Error("No public IPv4 address.");
    // Connect to the validated address while retaining HTTPS hostname verification.
    const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
      get(
        url,
        {
          agent: false,
          family: 4,
          headers: { "accept-encoding": "identity" },
          signal,
          lookup: (_hostname, _options, done) =>
            done(null, publicAddress.address, 4),
        },
        resolve,
      ).once("error", reject);
    });
    const status = upstream.statusCode ?? 0;
    const location = upstream.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      upstream.destroy();
      url = relayDestination(location, ownHost, url);
      continue;
    }
    return { response: upstream, url };
  }
  throw new Error("Too many redirects.");
}
