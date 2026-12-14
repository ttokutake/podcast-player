import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchManagedFeed, managedFeeds } from "./managed-feed";
import { feedLimit } from "./relay-policy";

const managedFeed = "https://www.example.org/feed.xml";
const { lookup, run } = vi.hoisted(() => ({ lookup: vi.fn(), run: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("node:child_process", () => ({
  execFile: Object.assign(vi.fn(), {
    [Symbol.for("nodejs.util.promisify.custom")]: run,
  }),
}));

describe("managed RSS", () => {
  const signal = new AbortController().signal;
  const ok = "1|0|200|text/xml|";
  beforeEach(() => {
    vi.stubEnv("https_proxy", "http://proxy.example.test:8080");
    vi.stubEnv("no_proxy", "localhost");
    lookup.mockResolvedValue([{ address: "1.1.1.1" }]);
    run.mockResolvedValue({
      stdout: Buffer.from("<rss/>"),
      stderr: Buffer.from(ok),
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });
  it("only requests the configured URL with TLS and size limits", async () => {
    const result = await fetchManagedFeed(new URL(managedFeed), signal);
    expect(result.url.href).toBe(managedFeed);
    const [program, args, options] = run.mock.calls[0];
    expect(program).toBe("curl");
    expect(args).toContain("--globoff");
    expect(args[0]).toBe("-q");
    expect(args.at(-1)).toBe(managedFeed);
    expect(args).toEqual(
      expect.arrayContaining([
        "=https",
        "--max-redirs",
        "0",
        "--max-time",
        "15",
        "--max-filesize",
        String(feedLimit),
      ]),
    );
    expect(args).not.toContain("--location");
    expect(args).not.toContain("--insecure");
    expect(options.maxBuffer).toBe(feedLimit);
  });
  it.each(["*", ".example.org", "www.example.org"])(
    "honors proxy exclusions %s",
    async (value) => {
      vi.stubEnv("no_proxy", value);
      await expect(
        fetchManagedFeed(new URL(managedFeed), signal),
      ).rejects.toThrow();
      expect(run).not.toHaveBeenCalled();
    },
  );
  it("rejects mixed DNS answers", async () => {
    lookup.mockResolvedValue([
      { address: "1.1.1.1" },
      { address: "127.0.0.1" },
    ]);
    await expect(
      fetchManagedFeed(new URL(managedFeed), signal),
    ).rejects.toThrow("address");
    expect(run).not.toHaveBeenCalled();
  });
  it.each([
    "1|0|302|text/xml|",
    "1|0|200|text/html|",
    "0|0|200|text/xml|",
    "1|1|200|text/xml|",
    "1|0|200|text/xml|gzip",
  ])("rejects %s", async (meta) => {
    run.mockResolvedValue({
      stdout: Buffer.from("x"),
      stderr: Buffer.from(meta),
    });
    await expect(
      fetchManagedFeed(new URL(managedFeed), signal),
    ).rejects.toThrow("response");
  });
  it("rejects oversized feeds", async () => {
    run.mockResolvedValue({
      stdout: Buffer.alloc(feedLimit + 1),
      stderr: Buffer.from(ok),
    });
    await expect(
      fetchManagedFeed(new URL(managedFeed), signal),
    ).rejects.toThrow("response");
  });
});

describe("managed feed configuration", () => {
  it("defaults to no feeds", () => expect(managedFeeds().size).toBe(0));
  it.each([
    "http://example.org/",
    "https://*.example.org/",
    "https://example.org/*",
    "https://user:pass@example.org/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://example.org/feed#x",
    "https://example.org:444/rss",
    "https://example.org/a/../rss",
    "https://example.org:443/rss",
  ])("rejects invalid entries including mixed lists (%s)", (entry) => {
    expect(() => managedFeeds(`${managedFeed} ${entry}`)).toThrow(
      "Invalid entry",
    );
  });
});
