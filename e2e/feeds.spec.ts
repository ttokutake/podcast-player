import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { serveTestAudio, wave } from "./audio-fixture";
import { chooseEpisodeAction } from "./episode-menu";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

function feed(
  title: string,
  days: number[],
  audioUrl: (day: number) => string = () => "/test-audio.wav",
) {
  return `<rss version="2.0" xmlns:pod="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>${title}</title>${days
    .map(
      (day) =>
        `<item><title>${title} ${day}</title><guid>${day}</guid><pubDate>${new Date(Date.UTC(2026, 0, day)).toUTCString()}</pubDate><enclosure url="${audioUrl(day)}" type="audio/wav"/>${day % 2 ? `<pod:episode>${day + 100}</pod:episode>` : ""}</item>`,
    )
    .join("")}</channel></rss>`;
}

async function subscribe(page: Page, path: string, title: string) {
  const panel = page.locator(".feed-panel");
  if ((await panel.getAttribute("open")) === null)
    await panel.locator("summary").click();
  await page
    .getByLabel("RSSフィードのURL", { exact: true })
    .fill(new URL(path, page.url()).href);
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await expect(
    page.locator("summary").getByText(title, { exact: true }),
  ).toBeVisible();
}

test("opens the last selected page again after reloading and reopening", async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "表示" });
  await expect(nav.getByRole("button")).toHaveText([
    "番組",
    "新着",
    "プレイリスト",
  ]);
  await expect(nav.locator("svg")).toHaveCount(0);
  await expect(
    nav.getByRole("button", { name: "番組", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await nav.getByRole("button", { name: "新着", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "新着エピソード" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto(baseURL ?? "/");
  await expect(
    reopened.getByRole("region", { name: "プレイリスト" }),
  ).toBeVisible();
  await reopened.evaluate(() => {
    localStorage.removeItem("podcast-player:view:v1");
    localStorage.setItem(
      "podcast-player:shows:v1",
      JSON.stringify([
        {
          url: "https://feeds.example.test/show.xml",
          title: "登録済みの番組",
          episodes: [],
        },
      ]),
    );
  });
  await reopened.reload();
  await expect(
    reopened.getByRole("region", { name: "番組", exact: true }),
  ).toBeVisible();
});

test("registers feeds and lets listeners manage what appears in latest", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "podcast-player:feed-history:v1",
      JSON.stringify([
        { title: "旧履歴", url: "https://old.example.com/feed.xml" },
      ]),
    );
  });
  await page.route("**/invalid.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: "<rss>",
    }),
  );
  for (const [path, title, days] of [
    ["feed-a", "番組A", [1, 3, 9, 5, 7]],
    ["feed-b", "番組B", [8, 4]],
  ] as const) {
    await page.route(`**/${path}.xml`, (route) =>
      route.fulfill({
        contentType: "application/rss+xml",
        body: feed(title, [...days]).replace(
          "</channel>",
          "<description>研究開発 R&D の番組</description></channel>",
        ),
      }),
    );
  }
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  const invalidUrl = new URL("/invalid.xml", page.url()).href;
  const input = page.getByRole("textbox", {
    name: "RSSフィードのURL",
    exact: true,
  });
  await input.fill(
    [
      new URL("/feed-a.xml", page.url()).href,
      invalidUrl,
      new URL("/feed-b.xml", page.url()).href,
    ].join("\n"),
  );
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await expect(page.locator(".show-summary")).toHaveCount(2);
  await expect(page.getByRole("alert")).toContainText("有効なRSSフィード");
  await expect(input).toHaveValue(invalidUrl);
  await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
    "2件を追加し、1件を追加できませんでした。",
  );

  const history = page.getByRole("list", { name: "以前登録した番組" });
  await input.click();
  await expect(history).toHaveCount(0);
  await input.fill("旧履歴");
  await expect(history).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      JSON.parse(
        localStorage.getItem("podcast-player:feed-history:v1") ?? "[]",
      ),
    ),
  ).toEqual([{ title: "旧履歴", url: "https://old.example.com/feed.xml" }]);
  await input.fill("");

  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 5000));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "番組の操作: 番組B" }).click();
  await page
    .getByRole("button", { name: "RSSフィードのURLをコピー: 番組B" })
    .click();
  await expect(
    page.getByText("RSSフィードのURLをコピーしました。"),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    new URL("/feed-b.xml", page.url()).href,
  );
  await page.clock.runFor(2999);
  await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
    "RSSフィードのURLをコピーしました。",
  );
  await page.clock.runFor(1);
  await expect(page.getByRole("status", { name: "操作結果" })).toBeEmpty();
  await page.clock.resume();

  await page.getByRole("button", { name: "新着", exact: true }).click();
  const toast = page.getByRole("status", { name: "操作結果" });
  await expect(toast).toBeEmpty();
  const latest = page.getByRole("region", { name: "新着エピソード" });
  const titles = latest.locator("li strong");
  await expect(titles).toHaveText([
    "番組A 3",
    "番組B 4",
    "番組A 5",
    "番組A 7",
    "番組B 8",
    "番組A 9",
  ]);
  await latest.getByRole("button", { name: /^番組A 9/ }).click();
  const player = page.getByRole("region", { name: "プレイヤー" });
  await expect(player).toContainText("#109");
  await expect(
    player.getByRole("button", { name: "再生", exact: true }),
  ).toBeDisabled();
  await latest
    .getByRole("button", { name: "再生済みにする: 番組A 9", exact: true })
    .click();
  await expect(titles.last()).toHaveText("番組B 8");
  await expect(toast).toHaveText("再生済みにしました。");

  await page.reload();
  await expect(
    page.getByRole("button", { name: "新着", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "番組", exact: true }).click();
  await page.locator("summary").getByText("番組A", { exact: true }).click();
  await chooseEpisodeAction(page, "番組A 9", "未再生に戻す");
  await expect(toast).toHaveText("未再生に戻しました。");
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await expect(titles.last()).toHaveText("番組A 9");
});

test("registers the final feed URL and rejects duplicate aliases", async ({
  page,
}) => {
  const server = createServer((request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    if (request.url === "/alias.xml") {
      response.writeHead(301, { location: "/feed.xml" }).end();
    } else {
      response
        .writeHead(200, { "content-type": "application/rss+xml" })
        .end(feed("転送先の番組", [1]));
    }
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Feed server did not bind a TCP port.");
    const origin = `http://127.0.0.1:${address.port}`;
    const alias = `${origin}/alias.xml`;
    const final = `${origin}/feed.xml`;
    await page.goto("/");
    await subscribe(page, alias, "転送先の番組");
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page
      .getByRole("button", { name: "番組の操作: 転送先の番組" })
      .click();
    await page
      .getByRole("button", { name: "RSSフィードのURLをコピー: 転送先の番組" })
      .click();
    await expect(
      page.getByText("RSSフィードのURLをコピーしました。"),
    ).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      final,
    );
    for (const url of [final, alias]) {
      await page
        .getByRole("textbox", { name: "RSSフィードのURL", exact: true })
        .fill(url);
      await page.getByRole("button", { name: "登録", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText(
        "この番組は登録済みです。",
      );
      await expect(page.locator(".show-summary")).toHaveCount(1);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("removing a playing show clears its files and persists removal", async ({
  page,
}) => {
  await serveTestAudio(page);
  for (const [path, title, day] of [
    ["remove", "削除対象", 1],
    ["keep", "残す番組", 2],
  ] as const) {
    await page.route(`**/${path}.xml`, (route) =>
      route.fulfill({
        contentType: "application/rss+xml",
        body: feed(title, [day]),
      }),
    );
  }
  await page.goto("/");
  await subscribe(page, "/remove.xml", "削除対象");
  await subscribe(page, "/keep.xml", "残す番組");
  await page.locator("summary").getByText("削除対象", { exact: true }).click();
  await chooseEpisodeAction(page, "削除対象 1");
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await page
    .getByRole("button", {
      name: "プレイリストに追加: 残す番組 2",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const list = page.getByRole("region", { name: "プレイリスト", exact: true });
  await expect(list.locator("li strong")).toHaveText([
    "削除対象 1",
    "残す番組 2",
  ]);
  await expect(
    list.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toHaveCount(2);
  await list.getByRole("button", { name: /^削除対象 1/ }).click();
  await expect(
    page.getByRole("button", { name: "一時停止", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "番組", exact: true }).click();
  const remove = page.getByRole("button", {
    name: "番組を削除: 削除対象",
    exact: true,
  });
  const actions = page.getByRole("button", { name: "番組の操作: 削除対象" });
  const confirmation = page.getByRole("dialog", {
    name: "削除して良いですか？",
  });
  await actions.click();
  await remove.click();
  await expect(confirmation).toContainText("削除対象");
  await expect(
    confirmation.getByRole("button", { name: "キャンセル" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirmation).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(
    page.getByRole("button", { name: "一時停止", exact: true }),
  ).toBeVisible();
  await actions.click();
  await remove.click();
  await confirmation.getByRole("button", { name: "削除", exact: true }).click();
  await expect(page.getByText("番組を削除しました。")).toBeVisible();
  await expect(page.locator("audio")).toHaveCount(0);
  const savedUrls = () =>
    page.evaluate(async () => {
      const cache = await caches.open("podcast-player:audio:v1");
      return (await cache.keys()).map(
        ({ url }) =>
          new URL(
            JSON.parse(new URL(url).searchParams.get("episode") ?? "[]")[0],
          ).pathname,
      );
    });
  await expect.poll(savedUrls).toEqual(["/keep.xml"]);
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(list.locator("li strong")).toHaveText(["残す番組 2"]);

  await page.reload();
  await page.getByRole("button", { name: "番組", exact: true }).click();
  await expect(page.locator(".show-summary > span:last-child")).toHaveText([
    "残す番組",
  ]);
});

async function openQueue(page: Page) {
  await page.route("**/queue-*.wav", (route) => {
    const path = new URL(route.request().url()).pathname;
    const day = Number(path.match(/queue-(\d+)\.wav/)?.[1]);
    const body = Buffer.from(wave);
    body[44] = day;
    body[body.length - 1] = day;
    return route.fulfill({ contentType: "audio/wav", body });
  });
  await page.route("**/queue-feed.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: feed("連続再生", [1, 2, 3, 4], (day) => `/queue-${day}.wav`),
    }),
  );
  await page.goto("/");
  await subscribe(page, "/queue-feed.xml", "連続再生");
  await page.locator(".show-summary").click();
  for (const number of [1, 2, 3, 4]) {
    await chooseEpisodeAction(page, `連続再生 ${number}`);
  }
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const list = page.getByRole("region", { name: "プレイリスト", exact: true });
  const player = page.getByRole("region", { name: "プレイヤー" });
  await expect(
    list.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toHaveCount(4);
  return { list, player };
}

test("keeps the next track and saved positions when removing an earlier episode", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { list, player } = await openQueue(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  const seek = player.getByRole("slider", { name: "再生位置" });
  const stop = player.getByRole("button", { name: "エピソード終了時停止" });
  const audio = player.locator("audio");

  // 第4話の再生位置を保存し、終了時停止が働く前に別の回へ移る。
  await list.getByRole("button", { name: /^連続再生 4/ }).click();
  await player.getByRole("button", { name: "一時停止", exact: true }).click();
  await player.getByRole("heading").getByRole("button").click();
  await seek.fill("7.5");
  await stop.click();
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await list.getByRole("button", { name: /^連続再生 2/ }).click();
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  await chooseEpisodeAction(
    page,
    "連続再生 1",
    "プレイリストから削除: 連続再生 1",
  );
  await page.getByRole("button", { name: "削除", exact: true }).click();

  // 第1話を削除しても第3話を飛ばさず、第3話で停止して第4話はそのまま残す。
  for (const track of [2, 3]) {
    await expect(player.getByRole("heading")).toHaveText(`連続再生 ${track}`);
    await expect(audio).toHaveJSProperty("paused", false);
    await expect(seek).toBeEnabled();
    if (track === 3) await stop.click();
    await seek.fill("23.8");
  }
  await expect(player).toHaveCount(0);
  await page.reload();
  await expect(list.locator("li strong")).toHaveText(["連続再生 4"]);
  await expect(player).toHaveCount(0);
  const id = (day: number) =>
    JSON.stringify([new URL("/queue-feed.xml", page.url()).href, String(day)]);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}"),
    ),
  ).toEqual({
    episodeId: "",
    episodes: {
      [id(2)]: { played: true, position: 0 },
      [id(3)]: { played: true, position: 0 },
      [id(4)]: { played: false, position: 7.5 },
    },
  });
});

test("prepares only the next saved audio, discards stale URLs and hands off offline", async ({
  page,
  context,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (/\.wav$|\/api\/podcast-audio$/.test(request.url()))
      requests.push(request.url());
  });
  const { list, player } = await openQueue(page);
  await context.setOffline(true);
  const audio = player.locator("audio");
  const observed = await page.evaluateHandle(() => {
    const urls = new Set<string>();
    const sizes: number[] = [];
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    const read = FileReader.prototype.readAsArrayBuffer;
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      urls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      revoke(url);
      urls.delete(url);
    };
    FileReader.prototype.readAsArrayBuffer = function (blob) {
      sizes.push(blob.size);
      read.call(this, blob);
    };
    return { urls, sizes };
  });
  const urls = () => observed.evaluate((state) => [...state.urls]);
  await list.getByRole("button", { name: /^連続再生 2/ }).click();
  await expect.poll(urls).toHaveLength(2);
  const [current, oldNext] = await urls();
  await expect(audio).toHaveJSProperty("src", current);
  expect(await observed.evaluate((state) => state.sizes)).toEqual([64 * 1024]);
  await player.getByRole("button", { name: "一時停止", exact: true }).click();
  await expect.poll(urls).toEqual([current]);
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect.poll(urls).toHaveLength(2);
  const [, resumedNext] = await urls();
  expect(resumedNext).not.toBe(oldNext);
  await list
    .getByRole("button", { name: "並べ替え: 連続再生 4" })
    .press("ArrowUp");
  await expect.poll(urls).not.toContain(resumedNext);
  await expect.poll(urls).toHaveLength(2);
  const [, next] = await urls();
  await expect(audio).toHaveJSProperty("src", current);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.15;
  });
  await expect(player.getByRole("heading")).toHaveText("連続再生 4");
  await expect(audio).toHaveJSProperty("src", next);
  await expect
    .poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime))
    .toBeGreaterThan(0.2);
  const bytes = await audio.evaluate(async (a: HTMLAudioElement) => {
    const data = new Uint8Array(await (await fetch(a.src)).arrayBuffer());
    return [data.length, data[44], data.at(-1)];
  });
  expect(bytes).toEqual([wave.length, 4, 4]);
  await list.getByRole("button", { name: /^連続再生 3/ }).click();
  await expect.poll(urls).toHaveLength(1);
  await expect(player.getByRole("heading")).toHaveText("連続再生 3");
  expect(requests).toHaveLength(4);
});

test("a late cache hit cannot auto-start the next episode", async ({
  page,
}) => {
  const { list, player } = await openQueue(page);
  await page.addInitScript(() => {
    const match = Cache.prototype.match;
    Cache.prototype.match = async function (request, options) {
      const key = new URL(
        request instanceof Request ? request.url : request,
      ).searchParams.get("episode");
      if (key && JSON.parse(key)[1] === "3") {
        await new Promise((resolve) =>
          window.addEventListener("release-cache", resolve, { once: true }),
        );
      }
      return match.call(this, request, options);
    };
  });
  await page.reload();
  await expect(list.getByRole("img", { name: "ダウンロード済み" })).toHaveCount(
    3,
  );
  await list.getByRole("button", { name: /^連続再生 2/ }).click();
  const audio = player.locator("audio");
  await expect(audio).toHaveJSProperty("duration", 24);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.15;
  });
  await expect(player.getByRole("heading")).toHaveText("連続再生 3");
  await expect(audio).not.toHaveAttribute("src");
  await page.evaluate(() => window.dispatchEvent(new Event("release-cache")));
  await expect(audio).toHaveJSProperty("duration", 24);
  await expect(audio).toHaveJSProperty("paused", true);
  await expect(audio).toHaveJSProperty("currentTime", 0);
});

for (const outcome of ["pending", "denied", "interrupted"] as const) {
  test(`requests the next track before saving even when play is ${outcome}`, async ({
    page,
  }) => {
    const { list, player } = await openQueue(page);
    const audio = player.locator("audio");
    await list.getByRole("button", { name: /^連続再生 2/ }).click();
    await expect(audio).toHaveJSProperty("duration", 24);
    await expect(audio).toHaveJSProperty("paused", false);
    const order = await audio.evaluate((media: HTMLAudioElement, result) => {
      const src = media.src;
      const play = media.play.bind(media);
      const events: string[] = [];
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && (media.ended || media.src !== src))
          events.push(key);
        save.call(this, key, value);
      };
      return new Promise<string[]>((resolve) => {
        media.play = () => {
          media.play = play;
          Storage.prototype.setItem = save;
          events.push(
            media.src !== src && media.src.startsWith("blob:")
              ? "next"
              : "wrong source",
          );
          resolve(events);
          if (result === "pending") return new Promise<void>(() => {});
          if (result === "denied")
            return Promise.reject(new DOMException("", "NotAllowedError"));
          const request = play();
          media.pause();
          return request;
        };
        media.currentTime = media.duration - 0.1;
      });
    }, outcome);
    expect(order).toEqual(["next"]);
    await expect(player.getByRole("heading")).toHaveText("連続再生 3");
    await expect(list.locator("li strong")).toHaveText([
      "連続再生 1",
      "連続再生 3",
      "連続再生 4",
    ]);
    const state = () =>
      page.evaluate(() => {
        const playback = JSON.parse(
          localStorage.getItem("podcast-player:v1") ?? "{}",
        );
        const queue = JSON.parse(
          localStorage.getItem("podcast-player:playlist:v1") ?? "[]",
        );
        const retained = JSON.parse(
          localStorage.getItem("podcast-player:audio-retention:v1") ?? "{}",
        );
        return {
          selected: playback.episodeId === queue[1].id,
          completed: Object.keys(retained).map((id) => playback.episodes[id]),
        };
      });
    await expect.poll(state).toEqual({
      selected: true,
      completed: [{ position: 0, played: true }],
    });
    await list
      .getByRole("button", { name: "並べ替え: 連続再生 1" })
      .press("ArrowDown");
    await player.getByRole("button", { name: "再生", exact: true }).click();
    await player.getByRole("button", { name: "一時停止", exact: true }).click();
    await player.getByRole("heading").getByRole("button").click();
    await player.getByRole("button", { name: "10秒進む" }).click();
    await page.reload();
    await expect
      .poll(() =>
        audio.evaluate((media: HTMLAudioElement) => media.currentTime),
      )
      .toBeGreaterThanOrEqual(10);
    await expect(list.locator("li strong")).toHaveText([
      "連続再生 3",
      "連続再生 1",
      "連続再生 4",
    ]);
  });
}

test("resumes the playlist after reload and closes the player at the end", async ({
  page,
}) => {
  const { list, player } = await openQueue(page);
  const playing = player.getByRole("button", { name: "一時停止", exact: true });
  await list.getByRole("button", { name: /^連続再生 2/ }).click();
  await expect(player.getByRole("heading")).toHaveText("連続再生 2");
  await expect(playing).toBeVisible();
  await playing.click();
  await page.reload();
  await expect(player.getByRole("heading")).toHaveText("連続再生 2");
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect(playing).toBeVisible();
  const details = player.getByRole("heading").getByRole("button");
  await details.click();
  const seek = player.getByRole("slider", { name: "再生位置" });
  await expect(seek).toBeEnabled();
  const media = player.locator("audio");
  await media.evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = audio.duration - 0.1;
  });
  await expect(player.getByRole("heading")).toHaveText("連続再生 3");
  await expect(playing).toBeVisible();
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(list.locator("li strong")).toHaveText([
    "連続再生 1",
    "連続再生 3",
    "連続再生 4",
  ]);
  await details.click();
  await expect(seek).toBeEnabled();
  await media.evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = audio.duration - 0.1;
  });
  await expect(player.getByRole("heading")).toHaveText("連続再生 4");
  await expect(playing).toBeVisible();
  await expect(seek).toBeEnabled();
  await media.evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = audio.duration - 0.1;
  });
  await expect(player).toHaveCount(0);
  await expect(list.locator("li strong")).toHaveText(["連続再生 1"]);
  await page.reload();
  await expect(player).toHaveCount(0);
  await expect(list.locator("li strong")).toHaveText(["連続再生 1"]);
  await list.getByRole("button", { name: /^連続再生 1/ }).click();
  await expect(player.getByRole("heading")).toHaveText("連続再生 1");
  await expect(seek).toBeHidden();
});

test("pauses the queue when the next episode could not be downloaded", async ({
  page,
}) => {
  await serveTestAudio(page);
  await page.route("**/blocked-feed.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: feed("取得できない話", [1, 2]).replace(
        "/test-audio.wav",
        "/unavailable.wav",
      ),
    }),
  );
  await page.route("**/unavailable.wav", (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.route("**/api/podcast-audio", (route) =>
    route.fulfill({ status: 502 }),
  );
  await page.goto("/");
  await subscribe(page, "/blocked-feed.xml", "取得できない話");
  await page.locator(".show-summary").click();
  for (const number of [2, 1]) {
    await chooseEpisodeAction(page, `取得できない話 ${number}`);
  }
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const list = page.getByRole("region", { name: "プレイリスト" });
  await expect(
    list.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toHaveCount(1);
  await expect(
    list.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toHaveCount(1);
  await list.getByRole("button", { name: /^取得できない話 2/ }).click();
  const player = page.getByRole("region", { name: "プレイヤー" });
  await expect(player.getByRole("button", { name: "一時停止" })).toBeVisible();
  const media = player.locator("audio");
  await expect
    .poll(() => media.evaluate((audio: HTMLAudioElement) => audio.duration))
    .toBe(24);
  await media.evaluate((audio: HTMLAudioElement) => {
    audio.currentTime = audio.duration - 0.1;
  });
  await expect(player.getByRole("heading")).toHaveText("取得できない話 1");
  await expect(
    player.getByRole("button", { name: "再生", exact: true }),
  ).toBeDisabled();
  await expect(media).toHaveJSProperty("paused", true);
  await expect(list.locator("li strong")).toHaveText(["取得できない話 1"]);
});

test.describe("mobile layout", () => {
  test("sorts shows by Japanese title and preserves subscription order for ties", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    const titles = ["ラジオ日和", "あさの便り", "かぜの音", "あさの便り"];
    await page.goto("/");
    const urls = titles.map(
      (_, i) => new URL(`/order-${i}.xml`, page.url()).href,
    );
    for (const [i, title] of titles.entries()) {
      await page.route(urls[i], (route) =>
        route.fulfill({
          contentType: "application/rss+xml",
          body: feed(title, [i + 1]),
        }),
      );
    }
    await page.locator(".feed-panel summary").click();
    await page
      .getByLabel("RSSフィードのURL", { exact: true })
      .fill(urls.join("\n"));
    await page.getByRole("button", { name: "登録", exact: true }).click();
    const cards = page.locator(".show-card");
    await expect(cards.locator(".show-summary > span:last-child")).toHaveText([
      "あさの便り",
      "あさの便り",
      "かぜの音",
      "ラジオ日和",
    ]);
    await cards.first().locator("summary").click();
    await expect(cards.first().locator("li strong")).toHaveText("あさの便り 2");
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("podcast-player:shows:v1") ?? "[]"),
    );
    expect(saved.map((show: { url: string }) => show.url)).toEqual(urls);
  });

  test("keeps input widths and row controls aligned when a show expands", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route("**/layout.xml", (route) =>
      route.fulfill({
        contentType: "application/rss+xml",
        body: feed(
          "長いタイトルのある番組",
          Array.from({ length: 24 }, (_, i) => i + 1),
        ).replace(
          "長いタイトルのある番組 24",
          "長いタイトルのある番組".repeat(8),
        ),
      }),
    );
    await page.goto("/");
    const input = page.getByLabel("RSSフィードのURL", { exact: true });
    await expect(input).toBeHidden();
    await page.locator(".feed-panel summary").click();
    const submit = page.getByRole("button", {
      name: "登録",
      exact: true,
    });
    await input.fill(new URL("/layout.xml", page.url()).href);
    await submit.click();
    const summary = page.locator(".show-summary");
    await expect(summary).toBeVisible();
    const measurements = () =>
      Promise.all(
        [input, submit].map((locator) =>
          locator.evaluate((element) => {
            const { x, width } = element.getBoundingClientRect();
            return { x, width };
          }),
        ),
      );
    const collapsed = await measurements();
    const region = page.getByRole("region", { name: "番組", exact: true });
    const rows = region.locator(".show-card .episode-row");
    await expect(rows).toHaveCount(0);
    const hasOverflow = () =>
      region.evaluate((element) => element.scrollHeight > element.clientHeight);
    expect(await hasOverflow()).toBe(false);
    const remove = region.getByRole("button", {
      name: "番組の操作: 長いタイトルのある番組",
      exact: true,
    });
    await expect(remove.locator("svg")).toBeVisible();
    await expect(remove).toHaveText("");
    const heading = await summary.boundingBox();
    const more = await remove.boundingBox();
    expect(
      heading &&
        more &&
        more.y >= heading.y &&
        more.y + more.height <= heading.y + heading.height,
    ).toBe(true);
    const toast = page.getByRole("status", { name: "操作結果" });
    await expect(toast).toHaveText("番組を追加しました。");
    await summary.focus();
    await summary.press("Enter");
    await expect(rows).toHaveCount(20);
    await expect(rows.last()).toContainText("長いタイトルのある番組 5");
    await expect(toast).toHaveText("番組を追加しました。");
    expect(await hasOverflow()).toBe(true);
    expect(await measurements()).toEqual(collapsed);

    const actionColumns = await rows.evaluateAll((elements) =>
      elements.map((element) => {
        const group = element.querySelector(".episode-actions");
        const action = group?.getBoundingClientRect();
        const row = element.getBoundingClientRect();
        return {
          x: action?.x,
          width: action?.width,
          centerOffset: action
            ? action.y + action.height / 2 - (row.y + row.height / 2)
            : Infinity,
        };
      }),
    );
    expect(actionColumns).toHaveLength(20);
    expect(
      new Set(actionColumns.map(({ x, width }) => JSON.stringify({ x, width })))
        .size,
    ).toBe(1);
    for (const { centerOffset } of actionColumns) {
      expect(Math.abs(centerOffset)).toBeLessThanOrEqual(1);
    }
    const addCover = await page
      .locator(".feed-panel summary .cover")
      .boundingBox();
    const episodeCover = await rows.first().locator(".cover").boundingBox();
    expect(addCover?.width).toBe(episodeCover?.width);
    expect(episodeCover?.x).toBeGreaterThan(addCover?.x ?? Infinity);
    const moreButton = rows
      .first()
      .getByRole("button", { name: /^エピソードの操作:/ });
    await expect(moreButton.locator("svg")).toBeVisible();
    expect((await moreButton.boundingBox())?.width).toBe(44);
    await moreButton.click();
    await page
      .getByRole("button", { name: "プレイリストに追加", exact: true })
      .click();
    await moreButton.click();
    await expect(
      page.getByRole("button", { name: /^プレイリストから削除:/ }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    const showAll = region.getByRole("button", {
      name: "すべて表示",
      exact: true,
    });
    await showAll.click();
    await expect(rows).toHaveCount(24);
    await expect(rows.last()).toContainText("長いタイトルのある番組 1");
    await expect(showAll).toHaveCount(0);
    await summary.click();
    await expect(rows).toHaveCount(0);
    expect(await measurements()).toEqual(collapsed);

    await summary.click();
    await rows
      .first()
      .getByRole("button", { name: /^長いタイトル/ })
      .click();
    const player = page.getByRole("region", { name: "プレイヤー" });
    const toggle = player.getByRole("heading").getByRole("button");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const [title, chevron, cover] = await Promise.all([
      toggle.boundingBox(),
      toggle.locator("svg").boundingBox(),
      player.locator(".player-details > .cover").boundingBox(),
    ]);
    if (!title || !chevron || !cover)
      throw new Error("Missing player elements");
    expect(title.y + title.height).toBeLessThan(cover.y);
    expect(chevron.y + chevron.height).toBeLessThan(cover.y);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

test("scrolls overflowing mini-player titles at a steady pace and wraps them when expanded", async ({
  page,
}) => {
  const longTitle = "スクロールするエピソードのタイトル".repeat(4);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route("**/title.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: feed("タイトルの検証", [1, 2])
        .replace("タイトルの検証 2", longTitle)
        .replace("タイトルの検証 1", "短い話"),
    }),
  );
  await page.goto("/");
  await subscribe(page, "/title.xml", "タイトルの検証");
  await page.locator(".show-summary").click();
  await page.getByRole("button", { name: new RegExp(`^${longTitle}`) }).click();
  const toggle = page.getByRole("heading").getByRole("button", {
    name: longTitle,
    exact: true,
  });
  const title = toggle.locator(".player-title-text");
  const count = () =>
    title.evaluate((element) => element.getAnimations().length);
  await expect.poll(count).toBe(1);
  const scroll = await title.evaluate((element) => {
    const animation = element.getAnimations()[0];
    if (!animation) throw new Error("The title did not animate.");
    animation.pause();
    const duration = Number(animation.effect?.getTiming().duration);
    const position = (time: number) => {
      animation.currentTime = time;
      return new DOMMatrixReadOnly(getComputedStyle(element).transform).m41;
    };
    return {
      distance: element.scrollWidth - (element.parentElement?.clientWidth ?? 0),
      duration,
      start: position(1400),
      middle: position(2500),
      end: position(duration - 1500),
      hold: position(duration - 100),
    };
  });
  expect(scroll.distance).toBeGreaterThan(30);
  expect(scroll.start).toBe(0);
  expect(scroll.middle).toBeCloseTo(-30, 1);
  expect(Math.abs(scroll.end + scroll.distance)).toBeLessThan(1);
  expect(scroll.hold).toBeCloseTo(scroll.end, 1);

  await toggle.click();
  await expect.poll(count).toBe(0);
  await expect(title).toHaveText(longTitle);
  expect(
    await title.evaluate((element) => element.getClientRects().length),
  ).toBeGreaterThan(1);
  await toggle.click();
  await expect.poll(count).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(count).toBe(0);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: /^短い話/ }).click();
  const shortTitle = page.getByRole("heading").locator(".player-title-text");
  await expect(shortTitle).toHaveText("短い話");
  expect(
    await shortTitle.evaluate((element) => element.getAnimations().length),
  ).toBe(0);
});

test("shows accessible spinners while adding a feed and refreshing empty latest", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  let requests = 0;
  let release = () => {};
  await page.route("**/loading.xml", async (route) => {
    requests++;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({
      contentType: "application/rss+xml",
      body: feed("朝", [requests]),
    });
  });
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  await page
    .getByLabel("RSSフィードのURL")
    .fill(new URL("/loading.xml", page.url()).href);
  const submit = page.getByRole("button", { name: "登録", exact: true });
  const status = page.getByRole("status", { name: "RSSの更新" });
  const before = await submit.boundingBox();
  await submit.click();
  await expect.poll(() => requests).toBe(1);
  await expect(status).toHaveText("番組を取得しています。");
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await expect(submit.locator(".refresh-indicator")).toHaveCSS(
    "animation-name",
    "refresh-spin",
  );
  expect(await submit.boundingBox()).toEqual(before);
  release();
  await expect(submit).toBeEnabled();
  await expect(status).toBeEmpty();

  await page.locator(".show-summary").click();
  await chooseEpisodeAction(page, "朝 1", "再生済みにする");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await expect.poll(() => requests).toBe(2);
  await expect(status).toHaveText("エピソードを取得中…");
  const latest = page.getByRole("region", { name: "新着エピソード" });
  const ring = latest.locator(".refresh-indicator");
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute("aria-hidden", "true");
  await expect(ring).toHaveCSS("animation-name", "none");
  await expect(latest).toHaveText("");
  release();
  await expect(status).toBeEmpty();
  await expect(latest.locator("li")).toContainText("朝 2");
  await expect(page.locator(".refresh-indicator")).toHaveCount(0);
  expect(requests).toBe(2);
});

test("shares the hourly refresh between shows and latest across reloads", async ({
  page,
}) => {
  let requests = 0;
  let finishRefresh = () => {};
  const refreshGate = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  await page.route("**/hourly.xml", async (route) => {
    const request = ++requests;
    if (request === 3) await refreshGate;
    await route.fulfill({
      contentType: "application/rss+xml",
      body: feed("更新確認", [request === 3 ? 2 : 1]),
    });
  });
  await page.clock.install({ time: new Date("2026-12-06T01:00:00Z") });
  await page.goto("/");
  await subscribe(page, "/hourly.xml", "更新確認");
  const nav = page.getByRole("navigation", { name: "表示" });
  await nav.getByRole("button", { name: "新着", exact: true }).click();
  const readRefresh = () =>
    page.evaluate(() => localStorage.getItem("podcast-player:last-refresh:v1"));
  await expect.poll(readRefresh).not.toBeNull();
  await expect.poll(() => requests).toBe(2);
  const lastRefresh = Number(await readRefresh());
  await page.reload();
  await expect(
    page.getByRole("region", { name: "新着エピソード" }).locator("li"),
  ).toHaveCount(1);
  expect(requests).toBe(2);
  const showsTab = nav.getByRole("button", { name: "番組", exact: true });
  const latestTab = nav.getByRole("button", { name: "新着", exact: true });
  const latest = page.getByRole("region", { name: "新着エピソード" });
  const loading = page.getByRole("status", { name: "RSSの更新" });
  await showsTab.click();
  await latestTab.click();
  await expect(loading).toBeEmpty();
  await expect(latestTab.locator(".refresh-indicator")).toHaveCount(0);
  const firstRow = latest.locator("li").first();
  const topGap = () =>
    latest.evaluate((section) => {
      const row = section.querySelector("li");
      return row
        ? row.getBoundingClientRect().top - section.getBoundingClientRect().top
        : Infinity;
    });
  const idleGap = await topGap();
  expect(idleGap).toBeLessThanOrEqual(24);
  expect(requests).toBe(2);
  await page.clock.setFixedTime(lastRefresh + 60 * 60 * 1000);
  await showsTab.click();
  await expect.poll(() => requests).toBe(3);
  await expect(showsTab.locator(".refresh-indicator")).toBeVisible();
  await expect(latestTab.locator(".refresh-indicator")).toHaveCount(0);
  await latestTab.click();
  await expect(loading).toHaveText("エピソードを取得中…");
  await expect(showsTab.locator(".refresh-indicator")).toHaveCount(0);
  await expect(latestTab.locator(".refresh-indicator")).toBeVisible();
  await expect(latest.getByText("エピソードを取得中…")).toHaveCount(0);
  await expect(firstRow).toHaveText(/更新確認 1/);
  expect(await topGap()).toBe(idleGap);
  finishRefresh();
  await expect(loading).toBeEmpty();
  await expect(latestTab.locator(".refresh-indicator")).toHaveCount(0);
  await expect(firstRow).toHaveText(/更新確認 2/);
  expect(await topGap()).toBe(idleGap);
  await expect
    .poll(async () => Number(await readRefresh()))
    .toBe(lastRefresh + 60 * 60 * 1000);
  await expect(
    page.getByRole("button", { name: "更新", exact: true }),
  ).toHaveCount(0);
});

for (const width of [320, 390]) {
  test(`summarizes offline refresh failures without interrupting playback at ${width}px`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await serveTestAudio(page);
    const tab = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const paths = Array.from({ length: 11 }, (_, i) => `/show-${i}.xml`);
    const feeds = "**/show-*.xml";
    let requests = 0;
    let failures = 0;
    const serve = () =>
      page.route(feeds, (route) => {
        requests++;
        const index = paths.indexOf(new URL(route.request().url()).pathname);
        return index < failures
          ? route.fulfill({ status: 503 })
          : route.fulfill({
              contentType: "application/rss+xml",
              body: feed(`番組${index}`, [failures ? 2 : 1]),
            });
      });
    await serve();
    await page.goto("/");
    await page.locator(".feed-panel summary").click();
    await page
      .getByLabel("RSSフィードのURL")
      .fill(paths.map((path) => new URL(path, page.url()).href).join("\n"));
    await tab("登録").click();
    await expect(page.locator(".show-summary")).toHaveCount(paths.length);
    await page.locator(".show-summary").filter({ hasText: "番組0" }).click();
    await chooseEpisodeAction(page, "番組0 1");
    await tab("プレイリスト").click();
    await expect(
      page.getByRole("img", { name: "ダウンロード済み" }),
    ).toBeVisible();
    await page.locator(".playlist .episode").click();
    const audio = page.locator("audio");
    const time = () =>
      audio.evaluate((a) => (a as HTMLAudioElement).currentTime);
    await expect.poll(time).toBeGreaterThan(0);
    const src = await audio.getAttribute("src");
    expect(src).toMatch(/^blob:/);

    await page.unroute(feeds);
    await context.setOffline(true);
    await tab("新着").click();
    const notice = page.getByRole("alert");
    await expect(notice).toHaveText(
      "番組を更新できませんでした。前回の一覧を表示しています。",
    );
    expect((await notice.boundingBox())?.height).toBeLessThanOrEqual(60);
    const rows = page.locator(".latest-view li");
    await expect(rows).toHaveCount(paths.length);
    await expect(rows.first()).toBeInViewport();
    const position = await time();
    await expect.poll(time).toBeGreaterThan(position);
    await rows.last().scrollIntoViewIfNeeded();
    await serve();
    await context.setOffline(false);
    await expect(rows.last()).toBeInViewport();
    await tab("番組").click();
    await expect(notice).toContainText("前回の一覧");
    expect(requests).toBe(paths.length);

    const now = Date.now();
    failures = 2;
    await page.clock.setFixedTime(now + 3600001);
    await tab("新着").click();
    await expect(notice).toHaveText("2番組を更新できませんでした。");
    await expect(rows.locator("strong")).toContainText([
      "番組0 1",
      "番組1 1",
      "番組2 2",
    ]);
    await tab("番組").click();
    const marked = page
      .locator(".show-summary")
      .filter({ hasText: "更新失敗" });
    await expect(marked).toHaveCount(2);
    await expect(marked).toContainText([
      "番組0（更新失敗）",
      "番組1（更新失敗）",
    ]);
    failures = 0;
    await page.clock.setFixedTime(now + 7200002);
    await tab("新着").click();
    await expect(
      page.locator(".latest-view strong").filter({ hasText: "番組2 1" }),
    ).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(audio).toHaveAttribute("src", src ?? "");
    await expect(audio).toHaveJSProperty("paused", false);
    expect(requests).toBe(3 * paths.length);
  });
}

test("does not promise a previous list when no episodes are available", async ({
  page,
}) => {
  await page.route("**/empty.xml", (route) => route.fulfill({ status: 503 }));
  await page.addInitScript(() => {
    localStorage.setItem(
      "podcast-player:shows:v1",
      JSON.stringify([
        {
          title: "番組",
          url: new URL("/empty.xml", location.href).href,
          episodes: [],
        },
      ]),
    );
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText(
    "番組を更新できませんでした。",
  );
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "番組を更新できませんでした。",
  );
});

test("keeps cached episodes during refresh and never restores a deleted show", async ({
  page,
}) => {
  const cached = ["更新失敗", "削除予定"];
  let refreshing = false;
  let finishRefresh = () => {};
  const refreshGate = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  for (const [index, title] of cached.entries()) {
    await page.route(`**/refresh-${index}.xml`, async (route) => {
      if (!refreshing) {
        await route.fulfill({
          contentType: "application/rss+xml",
          body: feed(title, [1]),
        });
        return;
      }
      await refreshGate;
      if (index === 0) {
        await route.fulfill({ status: 503 });
      } else {
        await route.fulfill({
          contentType: "application/rss+xml",
          body: feed(title, [2]),
        });
      }
    });
  }
  await page.goto("/");
  for (const [index, title] of cached.entries())
    await subscribe(page, `/refresh-${index}.xml`, title);

  refreshing = true;
  const nav = page.getByRole("navigation", { name: "表示" });
  const latestTab = nav.getByRole("button", { name: "新着", exact: true });
  const showsTab = nav.getByRole("button", { name: "番組", exact: true });
  const latest = page.getByRole("region", { name: "新着エピソード" });
  const loading = page.getByRole("status", { name: "RSSの更新" });
  await latestTab.click();
  await expect(loading).toHaveText("エピソードを取得中…");
  await expect(latest.locator("li")).toHaveCount(2);

  await showsTab.click();
  await page.getByRole("button", { name: "番組の操作: 削除予定" }).click();
  await page.getByRole("button", { name: "番組を削除: 削除予定" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "削除", exact: true })
    .click();
  await latestTab.click();
  await expect(latestTab.locator(".refresh-indicator")).toBeVisible();
  await expect(latest.locator("li")).toHaveCount(1);

  finishRefresh();
  await expect(loading).toBeEmpty();
  await expect(latest.getByRole("alert")).toContainText("更新できませんでした");
  await expect(latest.locator("li")).toHaveText(/更新失敗 1/);
  await page.reload();
  await expect(latest.locator("li")).toHaveText(/更新失敗 1/);
});

test("merges a delayed RSS update with subscriptions changed in another tab", async ({
  page,
  context,
}) => {
  let updating = false;
  let finishRefresh = () => {};
  const gate = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  for (const [path, name] of [
    ["remove", "削除する番組"],
    ["keep", "更新する番組"],
    ["add", "追加する番組"],
  ]) {
    await context.route(`**/cross-tab-${path}.xml`, async (route) => {
      const refresh = updating && path !== "add";
      if (refresh) await gate;
      await route.fulfill({
        contentType: "application/rss+xml",
        body: feed(name, [refresh ? 2 : 1]),
      });
    });
  }

  await page.goto("/");
  await subscribe(page, "/cross-tab-remove.xml", "削除する番組");
  await subscribe(page, "/cross-tab-keep.xml", "更新する番組");
  updating = true;
  await page.getByRole("button", { name: "新着", exact: true }).click();
  const status = page.getByRole("status", { name: "RSSの更新" });
  await expect(status).toHaveText("エピソードを取得中…");

  const editing = await context.newPage();
  await editing.goto(page.url());
  await editing.getByRole("button", { name: "番組", exact: true }).click();
  await editing
    .getByRole("button", { name: "番組の操作: 削除する番組" })
    .click();
  await editing
    .getByRole("button", { name: "番組を削除: 削除する番組" })
    .click();
  await editing
    .getByRole("dialog")
    .getByRole("button", { name: "削除", exact: true })
    .click();
  await subscribe(editing, "/cross-tab-add.xml", "追加する番組");

  finishRefresh();
  await expect(status).toBeEmpty();
  const titles = page
    .getByRole("region", { name: "新着エピソード" })
    .locator("li strong");
  await expect(titles).toHaveText(["追加する番組 1", "更新する番組 2"]);
  await page.reload();
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await expect(titles).toHaveText(["追加する番組 1", "更新する番組 2"]);
});

test("reorders the playlist with the drag handle and persists the order", async ({
  page,
}) => {
  await serveTestAudio(page);
  await page.route("**/reorder.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: feed("並べ替え", [1, 2, 3]),
    }),
  );
  await page.goto("/");
  await subscribe(page, "/reorder.xml", "並べ替え");
  await page.locator(".show-summary").click();
  for (const id of [1, 2, 3]) {
    await chooseEpisodeAction(page, `並べ替え ${id}`);
  }
  const tab = page.getByRole("button", { name: "プレイリスト", exact: true });
  await tab.click();
  const list = page.getByRole("region", { name: "プレイリスト", exact: true });
  const source = await list
    .getByRole("button", { name: "並べ替え: 並べ替え 1", exact: true })
    .boundingBox();
  const rows = list.locator("li");
  const firstEpisode = await rows
    .first()
    .getByRole("button", { name: /^並べ替え 1/ })
    .boundingBox();
  const target = await rows.last().boundingBox();
  const nav = await page.getByRole("navigation").boundingBox();
  if (!source || !firstEpisode || !target || !nav)
    throw new Error("Playlist reorder controls must be visible.");
  expect(source.x + source.width).toBeLessThanOrEqual(firstEpisode.x);
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(target.x + 20, target.y + target.height / 4, {
    steps: 5,
  });
  await expect(rows.nth(1)).toHaveAttribute("data-drop-edge", "after");
  await page.mouse.move(target.x + 20, target.y + (target.height * 3) / 4);
  await expect(rows.last()).toHaveAttribute("data-drop-edge", "after");
  const below = target.y + target.height + 150;
  await page.mouse.move(target.x - 5, below);
  await expect(list.locator("[data-drop-edge]")).toHaveCount(0);
  await page.mouse.move(target.x + 20, nav.y + nav.height / 2);
  await expect(list.locator("[data-drop-edge]")).toHaveCount(0);
  await page.mouse.move(target.x + 20, below);
  await expect(rows.last()).toHaveAttribute("data-drop-edge", "after");
  await expect(list.locator("[data-drop-edge]")).toHaveCount(1);
  await page.mouse.up();
  await expect(list.locator("[data-drop-edge]")).toHaveCount(0);
  await expect(list.locator("li strong")).toHaveText([
    "並べ替え 2",
    "並べ替え 3",
    "並べ替え 1",
  ]);
  await page.reload();
  await tab.click();
  await expect(list.locator("li strong")).toHaveText([
    "並べ替え 2",
    "並べ替え 3",
    "並べ替え 1",
  ]);
  const lastGrip = await rows
    .last()
    .getByRole("button", { name: "並べ替え: 並べ替え 1", exact: true })
    .boundingBox();
  const firstRow = await rows.first().boundingBox();
  if (!lastGrip || !firstRow)
    throw new Error("Playlist rows must be visible after reload.");
  await page.mouse.move(
    lastGrip.x + lastGrip.width / 2,
    lastGrip.y + lastGrip.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(firstRow.x + 20, firstRow.y + firstRow.height / 4);
  await expect(rows.first()).toHaveAttribute("data-drop-edge", "before");
  await page.mouse.move(firstRow.x + 20, 0);
  await expect(list.locator("[data-drop-edge]")).toHaveCount(0);
  await page.mouse.up();
  await expect(list.locator("li strong")).toHaveText([
    "並べ替え 2",
    "並べ替え 3",
    "並べ替え 1",
  ]);
  const grip = list.getByRole("button", {
    name: "並べ替え: 並べ替え 1",
    exact: true,
  });
  await grip.press("ArrowUp");
  await expect(list.locator("li strong")).toHaveText([
    "並べ替え 2",
    "並べ替え 1",
    "並べ替え 3",
  ]);
  await grip.press("ArrowDown");
  await expect(list.locator("li strong")).toHaveText([
    "並べ替え 2",
    "並べ替え 3",
    "並べ替え 1",
  ]);
  await expect(page.getByRole("status", { name: "操作結果" })).toBeEmpty();
});

test.describe("playlist artwork", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390]) {
    test(`adds titles once and plays saved episodes from Shows and Latest at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      let downloads = 0;
      await page.route("**/test-audio.wav", (route) => {
        downloads++;
        return route.fulfill({ contentType: "audio/wav", body: wave });
      });
      await page.route("**/titles.xml", (route) =>
        route.fulfill({
          contentType: "application/rss+xml",
          body: feed("散歩", [1, 2]),
        }),
      );
      await page.goto("/");
      await subscribe(page, "/titles.xml", "散歩");
      await page.locator(".show-summary").tap();
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      for (const day of [1, 2]) {
        if (day === 2) await button("新着").tap();
        const title = `散歩 ${day}`;
        const add = button(`プレイリストに追加する: ${title}`);
        if (width === 320) await add.locator("strong").tap();
        else await add.press(day === 1 ? "Enter" : "Space");
        const play = button(`再生: ${title}`);
        await expect(play).toBeEnabled();
        await expect(play).toBeFocused();
        const player = page.locator(".player");
        if (day === 1) await expect(player).toHaveCount(0);
        else await expect(player.locator("h2")).toHaveText("散歩 1");
        if (width === 320) await play.tap();
        else await play.press(day === 1 ? "Space" : "Enter");
        await expect(player.locator("h2")).toHaveText(title);
        await expect(button(`再生中: ${title}`)).toBeDisabled();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(player.locator("audio")).toHaveJSProperty("paused", false);
      }
      await expect(button("プレイリストから削除: 散歩 2")).toBeVisible();
      await button("プレイリスト").tap();
      await page.reload();
      await expect(page.locator(".playlist li strong")).toHaveText([
        "散歩 1",
        "散歩 2",
      ]);
      await expect(
        page.getByRole("img", { name: "ダウンロード済み" }),
      ).toHaveCount(2);
      expect(downloads).toBe(2);
    });

    test(`uses direct actions only in Latest and keeps menus in Shows and Playlist at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await serveTestAudio(page);
      await page.route("**/walk.xml", (r) =>
        r.fulfill({
          contentType: "application/rss+xml",
          body: feed("朝の散歩", [1, 2]),
        }),
      );
      await page.goto("/");
      await subscribe(page, "/walk.xml", "朝の散歩");
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const expectTextMenu = async (labels: string[]) => {
        const popover = page.locator(":popover-open");
        const items = popover.locator("button");
        await expect(items).toHaveText(labels);
        await expect(popover.locator("svg")).toHaveCount(0);
        await expect(popover).toBeInViewport({ ratio: 1 });
        // 最長のラベルがボタンのコンテンツ領域の幅いっぱいに収まることを確認する。
        const gaps = await items.evaluateAll((buttons) =>
          buttons.map((button) => {
            const text = document.createRange();
            text.selectNodeContents(button);
            const style = getComputedStyle(button);
            return (
              button.clientWidth -
              Number.parseFloat(style.paddingInlineStart) -
              Number.parseFloat(style.paddingInlineEnd) -
              text.getBoundingClientRect().width
            );
          }),
        );
        expect(Math.abs(Math.min(...gaps))).toBeLessThan(1);
        return (await popover.boundingBox())?.width ?? 0;
      };
      const dialog = page.getByRole("dialog", { name: "削除して良いですか？" });
      const expectCentered = async () => {
        await expect(dialog).toBeInViewport({ ratio: 1 });
        const offset = await dialog.evaluate((element) => {
          const { top, bottom, left, right } = element.getBoundingClientRect();
          return Math.max(
            Math.abs(top + bottom - innerHeight),
            Math.abs(left + right - innerWidth),
          );
        });
        expect(offset).toBeLessThanOrEqual(1);
      };
      const showMenu = button("番組の操作: 朝の散歩");
      await expect(showMenu.locator("svg")).toBeVisible();
      await page.locator(".feed-panel summary").tap();
      await showMenu.tap();
      const showWidth = await expectTextMenu(["RSS URLをコピー", "番組を削除"]);
      await button("番組を削除: 朝の散歩").tap();
      await expectCentered();
      await button("キャンセル").tap();
      await expect(showMenu).toBeFocused();
      await page.locator(".show-summary").tap();
      const menu = button("エピソードの操作: 朝の散歩 2");
      const add = button("プレイリストに追加");
      const remove = button("プレイリストから削除: 朝の散歩 2");
      await expect(menu.locator("svg")).toBeVisible();
      await menu.tap();
      await expectTextMenu(["プレイリストに追加", "再生済みにする"]);
      await add.tap();
      await expect(
        page.getByRole("img", { name: "ダウンロード済み" }),
      ).toBeVisible();
      await menu.tap();
      const queuedLabels = ["プレイリストから削除", "再生済みにする"];
      await expectTextMenu(queuedLabels);
      await remove.tap();
      await expectCentered();
      await expect(dialog).toContainText("朝の散歩 2");
      await button("キャンセル").tap();
      await expect(menu).toBeFocused();
      const enlarged = "html { font-size: 200% }";
      const zoom = await page.addStyleTag({ content: enlarged });
      await menu.tap();
      await expect(page.locator(":popover-open button")).toHaveText(
        queuedLabels,
      );
      await expect(page.locator(":popover-open")).toBeInViewport({ ratio: 1 });
      expect(
        await page
          .locator(":popover-open button")
          .evaluateAll((items) =>
            items.every(
              (item) =>
                item.clientHeight >= 44 && item.scrollWidth <= item.clientWidth,
            ),
          ),
      ).toBe(true);
      await zoom.evaluate((style) => style.parentNode?.removeChild(style));
      await page.keyboard.press("Escape");
      await button("新着").tap();
      await page.reload();
      const latestAdd = button("プレイリストに追加: 朝の散歩 2");
      const mark = button("再生済みにする: 朝の散歩 2");
      await expect(menu).toHaveCount(0);
      await expect(remove).toHaveAccessibleDescription(
        "プレイリストに追加済み",
      );
      const trash = "M4 6h16m-14 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7";
      await expect(remove.locator("path")).toHaveAttribute("d", trash);
      for (const action of [remove, mark]) {
        await expect(action.locator("svg")).toBeVisible();
        await expect(action).toBeInViewport({ ratio: 1 });
        const box = await action.boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      const latestZoom = await page.addStyleTag({ content: enlarged });
      await mark.scrollIntoViewIfNeeded();
      await expect(mark).toBeInViewport({ ratio: 1 });
      await expect(remove).toBeInViewport({ ratio: 1 });
      await latestZoom.evaluate((style) =>
        style.parentNode?.removeChild(style),
      );
      await remove.press("Enter");
      await expectCentered();
      await expect(dialog).toContainText("朝の散歩 2");
      await page.keyboard.press("Escape");
      await expect(remove).toBeFocused();
      await remove.tap();
      await expect(dialog).toContainText("朝の散歩 2");
      await button("削除").tap();
      await expect(
        page.getByText("プレイリストから削除しました。"),
      ).toBeVisible();
      await page.reload();
      await expect(latestAdd).toBeEnabled();
      await expect(latestAdd.locator("path").last()).toHaveAttribute(
        "d",
        "M17 12v9m-4.5-4.5h9",
      );
      await latestAdd.tap();
      await expect(remove.locator("path")).toHaveAttribute("d", trash);
      await expect(
        page.getByRole("img", { name: "ダウンロード済み" }),
      ).toBeVisible();
      await expect(button("プレイリストに追加: 朝の散歩 1")).toBeEnabled();
      await expect(
        page.getByRole("region", { name: "プレイヤー" }),
      ).toHaveCount(0);
      await button("プレイリスト").tap();
      await menu.tap();
      const playlistWidth = await expectTextMenu([
        "音声を再ダウンロード",
        "プレイリストから削除",
      ]);
      expect(playlistWidth).toBeGreaterThan(showWidth);
      await remove.tap();
      await expectCentered();
      await button("削除").tap();
      await button("新着").tap();
      await expect(latestAdd).toBeEnabled();
      await mark.tap();
      await expect(mark).toHaveCount(0);
      await button("番組").tap();
      await page.locator(".show-summary").tap();
      await menu.tap();
      await expectTextMenu(["プレイリストに追加", "未再生に戻す"]);
      await button("未再生に戻す").tap();
      await button("新着").tap();
      await expect(mark).toBeVisible();
    });

    test(`keeps status on the cover and actions at the edge at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      const art = width === 390;
      const title = "街の音";
      const names = ["朝の散歩", "雨の図書館", "夕暮れの駅"];
      await page.route("**/art.xml", (r) =>
        r.fulfill({
          contentType: "application/rss+xml",
          body: `<rss><channel><title>${title}</title>${art ? "<image><url>/art.svg</url></image>" : ""}${names.map((name, i) => `<item><title>${name}</title><enclosure url="/clip${i}.wav" type="audio/wav"/></item>`).join("")}</channel></rss>`,
        }),
      );
      await page.route("**/art.svg", (r) =>
        r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#123843"/><circle cx="23" cy="14" r="9" fill="#ffca71"/><path fill="#37998a" d="M0 16L36 30V36H0Z"/></svg>',
        }),
      );
      await page.route("**/clip0.wav", (r) =>
        r.fulfill({ contentType: "audio/wav", body: wave }),
      );
      await page.route("**/clip1.wav", (r) => r.abort());
      await page.route("**/api/podcast-audio", (r) =>
        r.fulfill({ status: 422 }),
      );
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/clip2.wav", async (r) => {
        await gate;
        await r.fulfill({ contentType: "audio/wav", body: wave });
      });
      await page.goto("/");
      await subscribe(page, "/art.xml", title);
      await page.locator(".show-summary").tap();
      for (const name of names) await chooseEpisodeAction(page, name);
      await expect(page.locator(".playlist-cover .failed")).toBeVisible();
      await expect(page.locator(".playlist-cover .downloading")).toBeVisible();
      for (const name of names) {
        await page
          .getByRole("button", { name: `エピソードの操作: ${name}` })
          .tap();
        await expect(
          page.getByRole("button", {
            name: `プレイリストから削除: ${name}`,
            exact: true,
          }),
        ).toBeEnabled();
        await page.keyboard.press("Escape");
      }
      await page
        .getByRole("button", { name: "プレイリスト", exact: true })
        .tap();
      const rows = page.locator(".playlist .episode-row");
      try {
        await expect(
          rows.first().locator(".episode"),
        ).toHaveAccessibleDescription("ダウンロード済み");
        await expect(rows.first().locator(".download-state")).toHaveCount(0);
        await expect(
          rows.nth(1).locator(".playlist-cover .failed"),
        ).toBeVisible();
        const pending = rows.last().locator(".playlist-cover");
        await expect(pending.locator(".cover")).toHaveCSS("opacity", "0.35");
        await expect(pending.locator("img")).toHaveCount(art ? 1 : 0);
        const ring = pending.locator(".download-ring");
        await expect(ring).toHaveCSS("animation-name", "download-spin");
        await page.emulateMedia({ reducedMotion: "reduce" });
        await expect(ring).toHaveCSS("animation-name", "none");
        await expect(ring).toBeVisible();
        const menu = rows.last().locator(".episode-actions > button");
        await expect(menu).toHaveCSS("width", "44px");
        expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        await menu.tap();
        await expect(
          page.getByRole("button", { name: "音声を再ダウンロード" }),
        ).toBeDisabled();
        await page.keyboard.press("Escape");
        await rows.first().locator(".episode").tap();
        await expect(page.locator("audio")).toHaveJSProperty("paused", false);
        await rows
          .first()
          .locator(".reorder-handle")
          .dragTo(rows.last(), { targetPosition: { x: 20, y: 55 } });
        await expect(rows.last().locator("strong")).toHaveText(names[0]);
      } finally {
        release();
      }
    });
  }
});

test("aligns the playlist with shows and latest before and after adding an episode", async ({
  page,
}) => {
  await serveTestAudio(page);
  await page.route("**/spacing.xml", (r) =>
    r.fulfill({ contentType: "application/rss+xml", body: feed("余白", [1]) }),
  );
  await page.goto("/");
  async function top(name: string, selector: string) {
    await page.getByRole("button", { name, exact: true }).click();
    return page
      .locator(selector)
      .first()
      .evaluate((el) => el.getBoundingClientRect().top);
  }
  for (const populated of [false, true]) {
    if (populated) {
      await page.getByRole("button", { name: "番組", exact: true }).click();
      await subscribe(page, "/spacing.xml", "余白");
      await page.locator(".show-summary").click();
      await chooseEpisodeAction(page, "余白 1");
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 740 });
      const shows = await top("番組", ".feed-panel");
      const latest = await top(
        "新着",
        populated ? ".latest-view li" : ".latest-view > p",
      );
      const playlist = await top(
        "プレイリスト",
        populated ? ".playlist li" : ".playlist > p",
      );
      expect.soft([latest, playlist]).toEqual([shows, shows]);
    }
  }
});
