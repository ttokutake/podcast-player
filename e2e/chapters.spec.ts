import { expect, type Page, test } from "@playwright/test";
import { serveTestAudio } from "./audio-fixture";

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });
const jsonUrl = "https://chapters.example.org/one.json";
const longTitle = "本編のとても長いチャプタータイトル".repeat(5);
async function prepare(page: Page) {
  await serveTestAudio(page);
  const entries = [
    [
      "対談",
      `<p:chapters version="1.2">
 <p:chapter start="0:12" title="${longTitle}"/>
 <p:chapter start="0" title="はじめに"/>
 <p:chapter start="0:01" title="近況"/>
 <p:chapter start="12.25" title="質問"/>
 <p:chapter start="0:18" title="おわりに"/>
 <p:chapter start="26" title="範囲外"/>
 </p:chapters>`,
    ],
    ["別冊", `<x:chapters url="${jsonUrl}" type="application/json+chapters"/>`],
    ["通常回", ""],
    [
      "休載",
      '<x:chapters url="https://chapters.example.org/missing" type="application/json+chapters"/>',
    ],
  ];
  await page.route("**/show.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: `<rss version="2.0" xmlns:p="http://podlove.org/simple-chapters" xmlns:x="https://podcastindex.org/namespace/1.0"><channel><title>音の手帳</title>${entries.map(([title, tags]) => `<item><title>${title}</title><guid>${title}</guid><enclosure url="/test-audio.wav" type="audio/wav"/>${tags}</item>`).join("")}</channel></rss>`,
    }),
  );
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  await page
    .getByLabel("RSSフィードのURL")
    .fill(new URL("/show.xml", page.url()).href);
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await page.locator("summary").getByText("音の手帳").click();
  for (const [title] of entries)
    await page
      .getByRole("button", {
        name: `プレイリストに追加: ${title}`,
        exact: true,
      })
      .click();
}
function controls(page: Page) {
  const player = page.getByRole("region", { name: "プレイヤー" });
  const detail = player.getByRole("heading").getByRole("button");
  const slider = player.getByRole("slider", { name: "再生位置" });
  const media = player.locator("audio");
  const picker = player.getByRole("combobox", { name: "チャプターを選択" });
  const select = async (title: string) => {
    await page
      .getByRole("region", { name: "番組", exact: true })
      .getByRole("button", { name: title, exact: true })
      .click();
    if (await slider.isHidden()) await detail.click();
    await expect(slider).toBeEnabled();
  };
  return { media, picker, slider, select, detail, player };
}

test("taps and seeks between chapters without changing playback state", async ({
  page,
}) => {
  await prepare(page);
  const { media, picker, slider, select, detail, player } = controls(page);
  await select("対談");
  const current = player.locator('[aria-current="true"]');
  await expect(current).toHaveAccessibleName(/^はじめに/);
  await expect(player.getByRole("button", { name: /範囲外/ })).toHaveCount(0);
  const marker = player.getByRole("button", { name: /おわりにの先頭/ });
  const markBox = await marker.boundingBox();
  const track = await slider.boundingBox();
  if (!markBox || !track) throw new Error("Missing chapter controls");
  expect(markBox.y + markBox.height).toBeLessThanOrEqual(track.y);
  expect(
    Math.abs(markBox.x + markBox.width / 2 - (track.x + 0.75 * track.width)),
  ).toBeLessThan(9);
  await marker.tap();
  await expect(media).toHaveJSProperty("currentTime", 18);
  await expect(media).toHaveJSProperty("paused", true);
  await picker.selectOption("12.25");
  await expect(media).toHaveJSProperty("currentTime", 12.25);
  await expect(current).toHaveAccessibleName(/^質問/);
  await picker.selectOption("12");
  await expect(player.locator(".chapter-title")).toHaveText(longTitle);
  expect(await player.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await slider.press("Home");
  await expect(current).toHaveAccessibleName(/^はじめに/);
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect(current).toHaveAccessibleName(/^近況/);
  await player.getByRole("button", { name: /おわりにの先頭/ }).press("Enter");
  await expect(current).toHaveAccessibleName(/^おわりに/);
  await expect(media).toHaveJSProperty("paused", false);
  await player.getByRole("button", { name: "一時停止", exact: true }).click();
  await page.reload();
  await detail.click();
  await expect(current).toHaveAccessibleName(/^おわりに/);
});

test("loads only selected chapter JSON, reuses it offline and isolates failures", async ({
  page,
  context,
}) => {
  let requests = 0;
  await page.route(jsonUrl, (route) => {
    requests++;
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        version: "1.2.0",
        chapters: [
          { startTime: 0, title: "序章" },
          { startTime: 10, title: "本題" },
        ],
      },
    });
  });
  await page.route("https://chapters.example.org/missing", (route) =>
    route.abort(),
  );
  await prepare(page);
  const { select, picker, media, player } = controls(page);
  await select("通常回");
  await expect(picker).toHaveCount(0);
  expect(requests).toBe(0);
  await select("別冊");
  await player.getByRole("button", { name: /本題の先頭/ }).tap();
  await expect(media).toHaveJSProperty("currentTime", 10);
  await expect
    .poll(() =>
      page.evaluate(async (url) => Boolean(await caches.match(url)), jsonUrl),
    )
    .toBe(true);
  const failure = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/missing"),
  );
  await select("休載");
  await failure;
  await expect(picker).toHaveCount(0);
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect
    .poll(() => media.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0);
  expect(requests).toBeGreaterThan(0);
  await page.unrouteAll({ behavior: "wait" });
  await context.setOffline(true);
  await select("別冊");
  await expect(player.locator('[aria-current="true"]')).toHaveAccessibleName(
    /^本題/,
  );
  await select("通常回");
  await expect(picker).toHaveCount(0);
});
