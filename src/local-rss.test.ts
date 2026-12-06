import { describe, expect, it } from "vitest";
import { feedListsAudio } from "../server/local-rss";

const audio = new URL("https://cdn.example.org/episodes/42.mp3");
const feed = new URL("https://cdn.example.org/episodes/feed.xml");
const enclosure = '<enclosure url="42.mp3" type="audio/mpeg"/>';

describe("local RSS enclosure selection", () => {
  it("only accepts an enclosure in an RSS item and a fully parsed feed", () => {
    const valid = `<rss><channel><item>${enclosure}</item></channel></rss>`;
    expect(feedListsAudio(valid, feed, audio, "localhost")).toBe(true);
    for (const xml of [
      `<rss><channel>${enclosure}</channel></rss>`,
      `<rss><channel><item><!--${enclosure}--></item></channel></rss>`,
      `<rss><channel><item><![CDATA[${enclosure}]]></item></channel></rss>`,
      `<!DOCTYPE rss SYSTEM "https://example.org/rss.dtd">${valid}`,
      `${valid}<`,
    ]) {
      expect(feedListsAudio(xml, feed, audio, "localhost")).toBe(false);
    }
  });
});
