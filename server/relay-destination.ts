export function relayDestination(value: string, ownHost: string, base?: URL) {
  const url = new URL(value, base);
  const host = url.hostname.replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    host === ownHost ||
    !/^(?:[a-z\d-]+\.)+[a-z][a-z\d-]*$/i.test(host) ||
    /\.(?:localhost|local|internal|test|invalid|example)$/i.test(host)
  ) {
    throw new Error("Unsupported destination.");
  }
  url.hostname = host;
  url.hash = "";
  return url;
}
