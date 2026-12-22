import { expect, test } from "@playwright/test";
import { chooseEpisodeAction } from "./episode-menu";

const rss = `<rss xmlns:i="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
<title>旅の手帖</title><description>番組自体の説明</description>
<item><title>港町を歩く</title><guid>1</guid><enclosure url="/audio.mp3"/>
<description><![CDATA[<p>波の音 &amp; 鳥の声<br>港町の朝。</p><script>document.title="bad"</script><img src="/external.jpg"><iframe src="/external.html"></iframe><a href="/link">今週のお便り</a>
${"長い本文".repeat(1200)}]]></description></item>
<item><title>山の駅</title><guid>2</guid><enclosure url="/audio.mp3"/></item>
<item><title>森の音</title><guid>3</guid><i:summary>一行目
二行目</i:summary><enclosure url="/audio.mp3"/></item>
</channel></rss>`;

for (const width of [320, 390, 900]) {
  test(`reads only saved episode descriptions without playback or requests at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 640 });
    const requests: string[] = [];
    await page.route("**/details.xml", (r) =>
      r.fulfill({ contentType: "application/rss+xml", body: rss }),
    );
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));
    await page.goto("/");
    await page.locator(".feed-panel summary").click();
    await page
      .getByLabel("RSSフィードのURL")
      .fill(new URL("/details.xml", page.url()).href);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("登録").click();
    await page.locator(".show-summary").click();
    const saved = () => page.evaluate(() => JSON.stringify(localStorage));
    const before = await saved();
    const count = requests.length;
    const trigger = button("エピソードの操作: 港町を歩く");
    await trigger.press("Enter");
    await button("詳細を見る").press("Enter");
    const dialog = page.getByRole("dialog", { name: "エピソードの詳細" });
    const close = button("閉じる");
    await expect(close).toBeFocused();
    const body = dialog.locator("p");
    const text = await body.innerText();
    expect(text.startsWith("波の音 & 鳥の声\n港町の朝。\n今週のお便り\n")).toBe(
      true,
    );
    expect(text).toHaveLength(4096);
    expect(text.endsWith("…")).toBe(true);
    await expect(dialog.locator("img,a,iframe,script,audio,svg")).toHaveCount(
      0,
    );
    const box = await dialog.boundingBox();
    if (!box) throw new Error("Missing details");
    if (width <= 390) expect(box.y + box.height).toBeCloseTo(640, 0);
    else expect(box.x + box.width / 2).toBeCloseTo(width / 2, 0);
    expect(
      await body.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
        return (
          element.scrollTop > 0 && element.scrollWidth <= element.clientWidth
        );
      }),
    ).toBe(true);
    await expect(close).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await chooseEpisodeAction(page, "山の駅", "詳細を見る");
    await expect(body).toHaveText("このエピソードには説明文がありません。");
    await close.click();
    await expect(dialog).toHaveCount(0);
    expect(await saved()).toBe(before);
    await expect(page.locator("audio")).toHaveCount(0);
    expect(requests).toHaveLength(count);
    expect(
      requests.filter(
        (path) => path.includes("external") || path.includes("audio"),
      ),
    ).toEqual([]);
    // A fresh subscription alone does not set the hourly refresh timestamp.
    await page.evaluate(() =>
      localStorage.setItem(
        "podcast-player:last-refresh:v1",
        String(Date.now()),
      ),
    );
    await page.reload();
    await button("新着").click();
    await button("エピソードの操作: 森の音").click();
    const menu = page.locator(":popover-open");
    await expect(menu.locator("button")).toHaveText([
      "詳細を見る",
      "プレイリストに追加",
      "再生済みにする",
    ]);
    await expect(menu.locator("svg")).toHaveCount(0);
    await button("詳細を見る").click();
    expect(await body.innerText()).toBe("一行目\n二行目");
    await close.click();
    expect(requests.filter((path) => path === "/details.xml")).toHaveLength(1);
  });
}

test("old subscriptions gain descriptions on normal refresh without losing history", async ({
  page,
}) => {
  let reads = 0;
  await page.route("**/details.xml", (r) => {
    reads++;
    return r.fulfill({ contentType: "application/rss+xml", body: rss });
  });
  await page.goto("/");
  const history = await page.evaluate(() => {
    const url = new URL("/details.xml", location.href).href;
    const id = JSON.stringify([url, "1"]);
    const state = JSON.stringify({
      episodeId: "",
      episodes: { [id]: { position: 18, played: false } },
    });
    localStorage.setItem(
      "podcast-player:shows:v1",
      JSON.stringify([
        {
          url,
          title: "旅の手帖",
          episodes: [
            {
              id,
              title: "港町を歩く",
              publishedAt: 0,
              audioUrl: new URL("/audio.mp3", url).href,
            },
          ],
        },
      ]),
    );
    localStorage.setItem("podcast-player:v1", state);
    localStorage.setItem("podcast-player:last-refresh:v1", String(Date.now()));
    return state;
  });
  await page.reload();
  await page.locator(".show-summary").click();
  await chooseEpisodeAction(page, "港町を歩く", "詳細を見る");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("このエピソードには説明文がありません。");
  await page.getByRole("button", { name: "閉じる" }).click();
  expect(reads).toBe(0);
  await page.clock.setFixedTime(Date.now() + 3600001);
  await page.getByRole("button", { name: "新着", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "エピソードの操作: 森の音" }),
  ).toBeVisible();
  await chooseEpisodeAction(page, "港町を歩く", "詳細を見る");
  await expect(dialog).toContainText("港町の朝。");
  expect(reads).toBe(1);
  expect(
    await page.evaluate(() => localStorage.getItem("podcast-player:v1")),
  ).toBe(history);
});

test("keeps descriptions inert without the browser HTML sanitizer", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, "setHTML", { value: undefined });
  });
  await page.route("**/details.xml", (route) =>
    route.fulfill({ contentType: "application/rss+xml", body: rss }),
  );
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  await page
    .getByLabel("RSSフィードのURL")
    .fill(new URL("/details.xml", page.url()).href);
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await page.locator(".show-summary").click();
  await chooseEpisodeAction(page, "港町を歩く", "詳細を見る");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("港町の朝。");
  await expect(dialog.locator("img,a,iframe,script")).toHaveCount(0);
});
