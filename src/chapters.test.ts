import { afterEach, expect, it, vi } from "vitest";
import {
  chapterSource,
  loadChapters,
  parseChapters,
  parseStart,
} from "./chapters";

const url = "https://chapters.example.org/episode.json";
const data = {
  version: "1.2.0",
  chapters: [{ startTime: 0, title: " Intro " }],
};
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

it("reads Podlove normal play times", () => {
  expect(
    ["01:35:52", "7:48", "35:12.250", "05:12:03.5", "37"].map(parseStart),
  ).toEqual([5752, 468, 2112.25, 18723.5, 37]);
  for (const invalid of ["", "1:60", "1:60:01", "-2", "1.2.3", "1:2", "NaN"])
    expect(parseStart(invalid)).toBeNaN();
});

it("sorts visible chapters and ignores duplicates and malformed values", () => {
  expect(
    parseChapters({
      ...data,
      chapters: [
        { startTime: 4.25, title: "Final" },
        ...data.chapters,
        { startTime: 0, title: "duplicate" },
        { startTime: 1, title: "silent", toc: false },
        { startTime: -1, title: "bad" },
        { startTime: 2, title: " " },
        { startTime: "20", title: "string" },
        null,
      ],
    }),
  ).toEqual([
    { start: 0, title: "Intro" },
    { start: 4.25, title: "Final" },
  ]);
  for (const bad of [
    null,
    {},
    { version: "2.0", chapters: [] },
    { ...data, chapters: Array(257).fill(data.chapters[0]) },
  ])
    expect(parseChapters(bad)).toEqual([]);
});

it("reads direct namespace children and ignores unsafe chapter links", () => {
  const ns = "http://podlove.org/simple-chapters";
  const child = {
    namespaceURI: ns,
    localName: "chapter",
    getAttribute: (key: string) => (key === "start" ? "0:03" : "Title"),
  };
  let link = "/episode.json";
  const item = {
    getElementsByTagNameNS: (namespace: string) =>
      namespace === ns
        ? [group]
        : [
            {
              parentElement: item,
              getAttribute: (key: string) =>
                key === "type" ? "application/json+chapters" : link,
            },
          ],
  } as unknown as Element;
  const group = { parentElement: item, children: [child] };
  expect(chapterSource(item, url)).toEqual([{ title: "Title", start: 3 }]);
  group.children = [];
  expect(chapterSource(item, url)).toBe(url);
  for (link of [
    "http://example.org/",
    "https://user:pass@example.org",
    "https://127.0.0.1/a",
  ])
    expect(chapterSource(item, url)).toBeUndefined();
});

it("uses bounded credential-free CORS and reuses cached data offline", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockRejectedValue(new TypeError());
  const cache = {
    put: vi.fn(),
    keys: async () => [],
    match: async () => cache.put.mock.calls[0][1],
  };
  vi.stubGlobal("caches", { open: async () => cache });
  vi.stubGlobal("fetch", fetch);
  const expected = [{ start: 0, title: "Intro" }];
  expect(await loadChapters(url, signal)).toEqual(expected);
  expect(fetch).toHaveBeenCalledWith(
    url,
    expect.objectContaining({
      mode: "cors",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: expect.any(AbortSignal),
    }),
  );
  expect(await loadChapters(url, signal)).toEqual(expected);
});

it("rejects failures and bounds the streamed body without trusting content length", async () => {
  for (const response of [
    new Response("bad"),
    new Response("error", { status: 404 }),
    new Response("{}", { headers: { "content-length": "999999" } }),
    new Response(" ".repeat(262145) + JSON.stringify(data)),
  ]) {
    vi.stubGlobal("fetch", async () => response);
    expect(await loadChapters(url, signal)).toEqual([]);
  }
});
