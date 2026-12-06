import { SaxesParser } from "saxes";
import { escapeBareRssAmpersands } from "../src/rss-text.ts";
import { relayDestination } from "./relay-destination.ts";

export function feedListsAudio(
  xml: string,
  feed: URL,
  audio: URL,
  ownHost: string,
) {
  const parser = new SaxesParser();
  const path: string[] = [];
  let matched = false;
  parser.on("doctype", () => {
    throw new Error("RSS document types are unsupported.");
  });
  parser.on("opentag", ({ name, attributes }) => {
    path.push(name);
    if (
      matched ||
      path.length !== 4 ||
      path.join("/") !== "rss/channel/item/enclosure"
    )
      return;

    const source = attributes.url?.trim();
    const type = attributes.type?.toLowerCase();
    if (
      !source ||
      (type &&
        !type.startsWith("audio/") &&
        type !== "application/octet-stream")
    )
      return;
    try {
      matched = relayDestination(source, ownHost, feed).href === audio.href;
    } catch {
      // Ignore enclosures whose URLs fail validation.
    }
  });
  parser.on("closetag", () => path.pop());
  try {
    parser.write(escapeBareRssAmpersands(xml)).close();
    return matched;
  } catch {
    return false;
  }
}
