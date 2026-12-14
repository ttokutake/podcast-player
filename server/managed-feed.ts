import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { promisify } from "node:util";
import { isBlockedIPv4 } from "./local-upstream.ts";
import { feedLimit } from "./relay-policy.ts";

// The managed proxy resolves the final address itself. Never forward user input.
export const managedFeed = "https://www.radionikkei.jp/podcast/young/rss.xml";

export async function fetchManagedFeed(signal: AbortSignal) {
  const url = new URL(managedFeed);
  const proxy = new URL(
    process.env.https_proxy || process.env.HTTPS_PROXY || "",
  );
  const exclusions = process.env.no_proxy || process.env.NO_PROXY || "";
  if (
    !["http:", "https:"].includes(proxy.protocol) ||
    proxy.username ||
    proxy.password ||
    proxy.pathname !== "/" ||
    proxy.search ||
    proxy.hash ||
    exclusions
      .toLowerCase()
      .split(/[,\s]+/)
      .some(
        (entry) =>
          entry === "*" ||
          (entry && url.hostname.endsWith(entry.replace(/\.$/, ""))),
      )
  ) {
    throw new Error("An approved HTTPS proxy is required.");
  }
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  signal.throwIfAborted();
  if (
    !addresses.length ||
    addresses.some(({ address }) => isBlockedIPv4(address))
  ) {
    throw new Error("Invalid feed address.");
  }
  const { stdout, stderr } = await promisify(execFile)(
    "curl",
    [
      "-q",
      "--silent",
      "--proto",
      "=https",
      "--max-redirs",
      "0",
      "--max-time",
      "15",
      "--max-filesize",
      String(feedLimit),
      "-H",
      "Accept-Encoding: identity",
      "-H",
      "Cache-Control: no-cache",
      "--write-out",
      "%{stderr}%{proxy_used}|%{ssl_verify_result}|%{http_code}|%{content_type}|%header{content-encoding}",
      managedFeed,
    ],
    {
      encoding: "buffer",
      signal,
      maxBuffer: feedLimit,
      env: {
        PATH: process.env.PATH,
        https_proxy: proxy.href,
        no_proxy: exclusions,
        SSL_CERT_FILE: process.env.SSL_CERT_FILE,
        SSL_CERT_DIR: process.env.SSL_CERT_DIR,
        CURL_CA_BUNDLE: process.env.CURL_CA_BUNDLE,
      },
    },
  );
  if (
    !stdout.length ||
    stdout.length > feedLimit ||
    !/^1\|0\|200\|(?:text\/xml|application\/(?:rss\+)?xml)(?:;[^|]*)?\|(?:identity)?$/i.test(
      stderr.toString(),
    )
  )
    throw new Error("Unexpected feed response.");
  return { body: stdout, url };
}
