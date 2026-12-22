import { expect, type Page, test } from "@playwright/test";
import { wave } from "./audio-fixture";
import { chooseEpisodeAction } from "./episode-menu";

async function setup(page: Page) {
  let feed = "both";
  const tab = (name: string) =>
    page.getByRole("navigation").getByRole("button", { name, exact: true });
  const episode = (name: string) =>
    `<item><title>${name}</title><guid>${name}</guid><enclosure url="/${name}.wav" type="audio/wav"/></item>`;
  await page.route("**/changes.xml", (r) =>
    feed === "failure"
      ? r.fulfill({ status: 503 })
      : r.fulfill({
          contentType: "application/rss+xml",
          body: `<rss><channel><title>テスト</title>${feed === "both" ? episode("old") : ""}${episode("new")}</channel></rss>`,
        }),
  );
  await page.route("**/api/podcast-feed", (r) => r.fulfill({ status: 503 }));
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  await page
    .getByLabel("RSSフィードのURL", { exact: true })
    .fill(new URL("/changes.xml", page.url()).href);
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await page.locator(".show-summary").click();
  await page.getByRole("button", { name: "old", exact: true }).click();
  const add = () => chooseEpisodeAction(page, "old");
  let now = Date.now();
  async function refresh(next: string) {
    await tab("プレイリスト").click();
    feed = next;
    now += 3600001;
    await page.clock.setFixedTime(now);
    await Promise.all([
      page.waitForResponse("**/changes.xml"),
      tab("番組").click(),
    ]);
    await expect(page.getByRole("status", { name: "RSSの更新" })).toBeEmpty();
    if (next === "failure")
      await expect(page.getByRole("alert")).toContainText("前回の一覧");
    await page.locator(".show-summary").click();
    await expect(page.locator(".show-episodes strong")).toHaveText(
      next === "new" ? ["new"] : ["old", "new"],
    );
    await tab("プレイリスト").click();
  }
  const state = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}"),
    );
  const ready = page.getByRole("img", { name: "ダウンロード済み" });
  const row = page.locator(".playlist .episode");
  const audio = page.locator("audio");
  return { add, refresh, state, ready, row, audio };
}

test("a playing snapshot survives RSS failure, removal, reload and completion", async ({
  page,
}) => {
  await page.route("**/old.wav", (r) =>
    r.fulfill({ body: wave, contentType: "audio/wav" }),
  );
  const { add, refresh, state, ready, row, audio } = await setup(page);
  await add();
  await page.getByRole("button", { name: "再生", exact: true }).click();
  const time = () => audio.evaluate((a: HTMLAudioElement) => a.currentTime);
  await expect.poll(time).toBeGreaterThan(0.3);
  const before = await time();
  await refresh("failure");
  await refresh("new");
  await expect(ready).toBeVisible();
  await expect.poll(time).toBeGreaterThan(before);
  await page.getByRole("button", { name: "一時停止", exact: true }).click();
  const id = (await state()).episodeId;
  await expect
    .poll(async () => (await state()).episodes[id]?.position ?? 0)
    .toBeGreaterThan(before);
  await page.route("**/old.wav", (r) => r.fulfill({ status: 404 }));
  await page.route("**/api/podcast-audio", (r) => r.fulfill({ status: 422 }));
  await page.reload();
  await expect(ready).toBeVisible();
  await expect.poll(time).toBeGreaterThan(before);
  await expect(row).toContainText("現在の番組一覧にありません");
  await page.getByRole("button", { name: "エピソードの操作: old" }).click();
  await page.getByRole("button", { name: "音声を再ダウンロード" }).click();
  await page
    .getByRole("button", { name: "再ダウンロード", exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  await page.reload();
  await expect(ready).toBeVisible();
  await expect.poll(time).toBeGreaterThan(before);
  await row.click();
  await expect(audio).toHaveJSProperty("paused", false);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.2;
  });
  await expect(row).toHaveCount(0);
  expect((await state()).episodes[id]).toEqual({ position: 0, played: true });
});

test("removing an item from RSS does not cancel its download", async ({
  page,
}) => {
  let finish = () => {};
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/old.wav", async (r) => {
    await gate;
    await r.fulfill({ body: wave, contentType: "audio/wav" });
  });
  const { add, refresh, ready } = await setup(page);
  try {
    await Promise.all([page.waitForRequest("**/old.wav"), add()]);
    await refresh("new");
    await expect(
      page.getByRole("img", { name: "ダウンロード中" }),
    ).toBeVisible();
  } finally {
    finish();
  }
  await expect(ready).toBeVisible();
});

test("a missing source and rejected relay keep the queue through reappearance", async ({
  page,
}) => {
  await page.route("**/old.wav", (r) => r.fulfill({ status: 404 }));
  await page.route("**/api/podcast-audio", (r) => r.fulfill({ status: 422 }));
  const { add, refresh, ready, row } = await setup(page);
  await add();
  await refresh("new");
  await Promise.all([
    page.waitForResponse("**/api/podcast-audio"),
    page.reload(),
  ]);
  await expect(
    page.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  await expect(row).toContainText("old");
  await refresh("both");
  await expect(row).not.toContainText("現在の番組一覧にありません");
  await page.route("**/old.wav", (r) =>
    r.fulfill({ body: wave, contentType: "audio/wav" }),
  );
  await page.getByRole("button", { name: "エピソードの操作: old" }).click();
  await page.getByRole("button", { name: "音声を再ダウンロード" }).click();
  await expect(ready).toBeVisible();
});

test("only an unresolvable selection is cleared on startup", async ({
  page,
}) => {
  const { refresh, state } = await setup(page);
  const id = (await state()).episodeId;
  expect(id).toBeTruthy();
  await refresh("new");
  await page.reload();
  await expect(page.locator(".playlist")).toBeVisible();
  await expect(page.locator("audio")).toHaveCount(0);
  expect((await state()).episodeId).toBe("");
});

test("an undecodable response does not mark a missing episode played or remove it", async ({
  page,
}) => {
  await page.route("**/old.wav", (r) =>
    r.fulfill({ contentType: "audio/mpeg", body: "invalid audio" }),
  );
  const { add, refresh, state, row } = await setup(page);
  await add();
  await refresh("new");
  await expect(page.locator(".player [role=alert]")).toContainText(
    "音声を読み込めませんでした",
  );
  const snapshot = await state();
  expect(snapshot.episodes[snapshot.episodeId]?.played).not.toBe(true);
  await expect(row).toContainText("old");
  await page.route("**/old.wav", (r) =>
    r.fulfill({ contentType: "audio/wav", body: wave }),
  );
  await page.getByRole("button", { name: "エピソードの操作: old" }).click();
  await page.getByRole("button", { name: "音声を再ダウンロード" }).click();
  await page
    .getByRole("button", { name: "再ダウンロード", exact: true })
    .click();
  await expect(page.locator("audio")).toHaveJSProperty("duration", 24);
  await expect(page.locator(".player [role=alert]")).toHaveCount(0);
});
