import { describe, expect, it } from "vitest";
import {
  audioDownloadUrl,
  localAudioRoute,
  markTonightAudioTarget,
} from "./local-audio-url";

const mediaUrl =
  "https://d3ctxlq1ktw2nl.cloudfront.net/staging/2026-11-3/44f9577e-804b-2d12-7a09-4b590535c87e.mp3";
const enclosure = (target: string) =>
  `https://anchor.fm/s/10c0ff8b8/podcast/play/130558711/${encodeURIComponent(target)}`;

describe("local audio URL", () => {
  it("routes the supported feed through the local server on loopback only", () => {
    const source = enclosure(mediaUrl);
    expect(markTonightAudioTarget(source)?.href).toBe(mediaUrl);
    expect(audioDownloadUrl(source, "127.0.0.1")).toBe(
      `${localAudioRoute}?${new URLSearchParams({ url: source })}`,
    );
    expect(audioDownloadUrl(source, "podcast.example.org")).toBe(source);
  });

  it("rejects different feeds, media hosts, protocols and malformed paths", () => {
    for (const source of [
      mediaUrl,
      enclosure(mediaUrl).replace("10c0ff8b8", "another-show"),
      enclosure(mediaUrl).replace("anchor.fm/", "anchor.fm.example.org/"),
      enclosure(mediaUrl.replace("https:", "http:")),
      enclosure(
        mediaUrl.replace("cloudfront.net", "cloudfront.net.example.org"),
      ),
      enclosure(mediaUrl.replace("/staging/", "/unrelated/")),
      enclosure(`${mediaUrl}?query=1`),
      `${enclosure(mediaUrl)}%GG`,
    ]) {
      expect(markTonightAudioTarget(source)).toBeUndefined();
      expect(audioDownloadUrl(source, "localhost")).toBe(source);
    }
  });
});
