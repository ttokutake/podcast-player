import { expect, type Page, test } from "@playwright/test";
import { serveTestAudio, wave } from "./audio-fixture";
import { chooseEpisodeAction } from "./episode-menu";

function actions(page: Page, title = "朝のエピソード") {
  return page.getByRole("button", {
    name: `エピソードの操作: ${title}`,
    exact: true,
  });
}

function redownload(page: Page) {
  return page.getByRole("button", {
    name: "音声を再ダウンロード",
    exact: true,
  });
}

async function openTestShow(page: Page) {
  await page.route("**/test-show.xml", (route) =>
    route.fulfill({
      contentType: "application/rss+xml",
      body: `<rss version="2.0"><channel><title>テスト番組</title>${[
        "朝のエピソード",
        "夕方のエピソード",
      ]
        .map(
          (title, index) =>
            `<item><title>${title}</title><guid>${index}</guid><enclosure url="/test-audio.wav" type="audio/wav"/></item>`,
        )
        .join("")}</channel></rss>`,
    }),
  );
  await page.goto("/");
  await page.locator(".feed-panel summary").click();
  await page
    .getByLabel("RSSフィードのURL")
    .fill(new URL("/test-show.xml", page.url()).href);
  await page.getByRole("button", { name: "登録", exact: true }).click();
  await page
    .locator("summary")
    .getByText("テスト番組", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "朝のエピソード", exact: true })
    .click();
}

test("plays audio and restores each episode's position", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, "persist", {
      value: async () => {
        const key = "test:persistence-requests";
        sessionStorage.setItem(
          key,
          String(Number(sessionStorage.getItem(key)) + 1),
        );
        return false;
      },
    });
  });
  await serveTestAudio(page);
  await openTestShow(page);
  const slider = page.getByRole("slider", { name: "再生位置" });
  const details = page
    .getByRole("region", { name: "プレイヤー" })
    .getByRole("heading")
    .getByRole("button");
  await expect(slider).toBeHidden();
  await details.click();
  await expect(slider).toBeVisible();
  await expect(
    page.getByRole("button", { name: "再生", exact: true }),
  ).toBeDisabled();
  await page.clock.install();
  for (const title of ["朝のエピソード", "夕方のエピソード"]) {
    await chooseEpisodeAction(page, title);
  }
  await expect(slider).toBeEnabled();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("test:persistence-requests"),
    ),
  ).toBe("1");
  const toast = page.getByRole("status", { name: "操作結果" });
  const player = page.getByRole("region", { name: "プレイヤー" });
  await expect(toast).toContainText("プレイリストに追加しました。");
  const toastBox = await toast.boundingBox();
  const playerBox = await player.boundingBox();
  expect(
    toastBox && playerBox && toastBox.y + toastBox.height <= playerBox.y,
  ).toBe(true);
  await page.clock.runFor(3000);
  await expect(toast).toBeEmpty();
  await page.clock.resume();
  const stop = player.getByRole("button", { name: "エピソード終了時停止" });
  const controlPositions = await player
    .locator(".controls")
    .evaluate((controls) => {
      const { left, right } = controls.getBoundingClientRect();
      return {
        center: (left + right) / 2,
        end: right,
        playCenter: controls.querySelector(".play")?.getBoundingClientRect().x,
        playWidth: controls.querySelector(".play")?.getBoundingClientRect()
          .width,
        stopEnd: controls.querySelector(".stop-at-end")?.getBoundingClientRect()
          .right,
      };
    });
  expect(
    (controlPositions.playCenter ?? 0) + (controlPositions.playWidth ?? 0) / 2,
  ).toBeCloseTo(controlPositions.center);
  expect(controlPositions.stopEnd).toBeCloseTo(controlPositions.end);
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  await stop.press("Space");
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "再生", exact: true }).click();
  await expect(toast).toBeEmpty();
  const audio = page.locator("audio");
  const readAudioPosition = () =>
    audio.evaluate((media: HTMLAudioElement) => media.currentTime);
  await expect.poll(readAudioPosition).toBeGreaterThan(0.2);
  await details.click();
  await expect(slider).toBeHidden();
  await expect(page.locator("audio")).toHaveJSProperty("paused", false);
  await expect(player.getByRole("button", { name: "10秒戻る" })).toBeVisible();
  await details.click();
  async function pauseAndResetPosition() {
    await player.getByRole("button", { name: "一時停止", exact: true }).click();
    await expect(audio).toHaveJSProperty("paused", true);
    await expect(
      player.getByRole("button", { name: "再生", exact: true }),
    ).toBeVisible();
    // Home emits no input event if the range is already rounded to zero.
    await expect(slider).not.toHaveValue("0");
    await slider.press("Home");
    await expectSeekPosition(0);
  }
  async function expectSeekPosition(seconds: number) {
    await expect
      .poll(() =>
        audio.evaluate((media: HTMLAudioElement) =>
          media.seeking ? -1 : media.currentTime,
        ),
      )
      .toBeCloseTo(seconds, 3);
    await expect(slider).toHaveValue(String(seconds));
  }
  await pauseAndResetPosition();
  await slider.press("ArrowRight");
  await expectSeekPosition(0.1);
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "夕方のエピソード", exact: true })
    .click();
  await expect(slider).toBeEnabled();
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  // Metadata can enable the slider before Chromium decodes the new audio.
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect.poll(readAudioPosition).toBeGreaterThan(0.2);
  await pauseAndResetPosition();
  await slider.press("ArrowRight");
  await expectSeekPosition(0.1);
  await slider.press("ArrowRight");
  await expectSeekPosition(0.2);
  await stop.click();
  await page.reload();
  await page.getByRole("button", { name: "番組", exact: true }).click();
  await details.click();
  await expect(slider).toHaveValue("0.2");
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  await page
    .locator("summary")
    .getByText("テスト番組", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "朝のエピソード", exact: true })
    .click();
  await expect(slider).toHaveValue("0.1");
  await expect(page.getByRole("combobox", { name: "再生速度" })).toHaveCount(0);
  const back = page.getByRole("button", { name: "10秒戻る", exact: true });
  const forward = page.getByRole("button", { name: "10秒進む", exact: true });
  await back.click();
  await expect(slider).toHaveValue("0");
  await forward.click();
  await expect(slider).toHaveValue("10");
  const [morning, evening] = ["0", "1"].map((guid) =>
    JSON.stringify([new URL("/test-show.xml", page.url()).href, guid]),
  );
  await chooseEpisodeAction(page, "夕方のエピソード", "再生済みにする");
  await page.reload();
  await details.click();
  await expect(slider).toHaveValue("10");
  await expect(page.locator(".times span")).toHaveText(["0:00:10", "0:00:24"]);
  await page.locator(".show-summary").click();
  await actions(page, "夕方のエピソード").click();
  await expect(
    page.getByRole("button", { name: "未再生に戻す", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const readPlayback = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}"),
    );
  expect(await readPlayback()).toEqual({
    episodeId: morning,
    episodes: {
      [morning]: { position: 10, played: false },
      [evening]: { position: 0, played: true },
    },
  });
  await chooseEpisodeAction(page, "朝のエピソード", "再生済みにする");
  const playback = await readPlayback();
  expect(playback.episodes[morning]).toEqual({ position: 0, played: true });
  await chooseEpisodeAction(page, "朝のエピソード", "未再生に戻す");
  await page.reload();
  await details.click();
  await expect(slider).toHaveValue("0");
});

test("supports device media actions and saves position when leaving the page", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const handlers = new Map<string, MediaSessionActionHandler>();
    Object.defineProperty(navigator, "mediaSession", {
      value: {
        setActionHandler(
          action: string,
          handler: MediaSessionActionHandler | null,
        ) {
          if (handler) handlers.set(action, handler);
          else handlers.delete(action);
        },
      },
    });
    window.addEventListener("test:media-action", (event) => {
      const action = (event as CustomEvent<MediaSessionAction>).detail;
      handlers.get(action)?.({ action });
    });
  });
  await serveTestAudio(page);
  await openTestShow(page);
  await chooseEpisodeAction(page, "朝のエピソード");
  const player = page.getByRole("region", { name: "プレイヤー" });
  const media = player.locator("audio");
  const play = player.getByRole("button", { name: "再生", exact: true });
  await expect(play).toBeEnabled();
  await play.click();

  const sendMediaAction = (action: MediaSessionAction) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(new CustomEvent("test:media-action", { detail })),
      action,
    );
  await sendMediaAction("pause");
  await expect(media).toHaveJSProperty("paused", true);
  await sendMediaAction("play");
  await expect(media).toHaveJSProperty("paused", false);
  expect(
    await page.evaluate(() => navigator.mediaSession.metadata?.title),
  ).toBe("朝のエピソード");

  const pageHidePosition = await media.evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = 9.25;
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    const state = JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}");
    return state.episodes?.[state.episodeId]?.position;
  });
  expect(pageHidePosition).toBeCloseTo(9.25, 1);
});

test("plays a saved episode from a blob when the open app goes offline", async ({
  page,
  context,
}) => {
  await serveTestAudio(page);
  await openTestShow(page);
  await chooseEpisodeAction(page, "夕方のエピソード");
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toBeVisible();

  // Remove fixture responses before disconnecting so they cannot satisfy requests.
  await page.unrouteAll({ behavior: "wait" });
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page
    .getByRole("region", { name: "プレイリスト", exact: true })
    .getByRole("button", { name: /^夕方のエピソード/ })
    .click();
  const media = page.locator("audio");
  await expect(media).toHaveAttribute("src", /^blob:/);
  const position = () =>
    media.evaluate((audio: HTMLAudioElement) => audio.currentTime);
  const start = await position();
  await expect.poll(position).toBeGreaterThan(start + 0.5);
});

test("retains completed audio for cellular reuse but deletes manually removed audio", async ({
  page,
}) => {
  await serveTestAudio(page);
  let finishDownload = () => {};
  const downloadGate = new Promise<void>((resolve) => {
    finishDownload = resolve;
  });
  await page.route("**/test-audio.wav", async (route) => {
    if (route.request().resourceType() === "fetch") await downloadGate;
    await route.fallback();
  });
  const savedCount = () =>
    page.evaluate(
      async () =>
        (await (await caches.open("podcast-player:audio:v1")).keys()).length,
    );
  try {
    await openTestShow(page);
    const playlist = page.getByRole("region", {
      name: "プレイリスト",
      exact: true,
    });
    await chooseEpisodeAction(page, "朝のエピソード");
    await chooseEpisodeAction(page, "夕方のエピソード");
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "ダウンロード中", exact: true }),
    ).toHaveCount(2);
    await playlist.getByRole("button", { name: /^朝のエピソード/ }).click();
    const play = page.getByRole("button", { name: "再生", exact: true });
    await expect(play).toBeDisabled();
    await expect(page.locator("audio")).not.toHaveAttribute("src");
    finishDownload();
    await expect(
      page.getByRole("img", { name: "ダウンロード済み", exact: true }),
    ).toHaveCount(2);
    await expect(play).toBeEnabled();
    await expect(page.locator("audio")).toHaveJSProperty("paused", true);
    await expect.poll(savedCount).toBe(2);

    // The application can still load, but the audio origin is now unavailable.
    await page.unroute("**/test-audio.wav");
    await page.route("**/test-audio.wav", (route) => route.abort());
    await page.reload();
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "ダウンロード済み", exact: true }),
    ).toHaveCount(2);
    const player = page.getByRole("region", { name: "プレイヤー" });
    const media = player.locator("audio");
    await playlist.getByRole("button", { name: /^朝のエピソード/ }).click();
    await expect
      .poll(() =>
        media.evaluate((audio: HTMLAudioElement) => audio.currentTime),
      )
      .toBeGreaterThan(0);
    await expect(media).toHaveAttribute("src", /^blob:/);
    await media.evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = audio.duration - 0.1;
    });
    await expect(player.getByRole("heading")).toHaveText("夕方のエピソード");
    await expect
      .poll(() =>
        media.evaluate((audio: HTMLAudioElement) => audio.currentTime),
      )
      .toBeGreaterThan(0);
    await expect.poll(savedCount).toBe(2);
    await expect(
      playlist.getByRole("button", { name: /^朝のエピソード/ }),
    ).toHaveCount(0);
    const savedPlayback = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}"),
      );
    const morning = JSON.stringify([
      new URL("/test-show.xml", page.url()).href,
      "0",
    ]);
    const evening = JSON.stringify([
      new URL("/test-show.xml", page.url()).href,
      "1",
    ]);
    await media.evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = 12;
    });
    await expect
      .poll(async () => (await savedPlayback()).episodes?.[evening]?.position)
      .toBeGreaterThanOrEqual(12);
    await expect(
      page.getByRole("button", { name: "一時停止", exact: true }),
    ).toBeVisible();
    await actions(page, "夕方のエピソード").click();
    await page
      .getByRole("button", {
        name: "プレイリストから削除: 夕方のエピソード",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "削除", exact: true })
      .click();
    await expect(player).toHaveCount(0);
    await expect.poll(savedCount).toBe(1);
    const playback = await savedPlayback();
    expect(playback.episodeId).toBe("");
    expect(playback.episodes).toEqual({
      [morning]: { position: 0, played: true },
    });
    await page.reload();
    await expect(player).toHaveCount(0);
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(playlist.locator(".episode-row")).toHaveCount(0);
    await expect(page.getByRole("img", { name: /ダウンロード/ })).toHaveCount(
      0,
    );
    await expect.poll(savedCount).toBe(1);
    await page.getByRole("button", { name: "新着", exact: true }).click();
    const latest = page.getByRole("region", { name: "新着エピソード" });
    await expect(latest.locator("li strong")).toHaveText(["夕方のエピソード"]);
    await page.getByRole("button", { name: "番組", exact: true }).click();
    await page.locator(".show-summary").click();
    await actions(page, "朝のエピソード").click();
    await expect(
      page.getByRole("button", { name: "未再生に戻す", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await reportCellular(page);
    await chooseEpisodeAction(page, "夕方のエピソード");
    await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
      "WiFiに接続してください",
    );
    await chooseEpisodeAction(page, "朝のエピソード");
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "ダウンロード済み", exact: true }),
    ).toHaveCount(1);
  } finally {
    finishDownload();
  }
});

async function reportCellular(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, "connection", {
      value: Object.assign(new EventTarget(), { type: "cellular" }),
    });
  });
}

for (const condition of ["expired", "missing"] as const) {
  test(`blocks re-adding ${condition} audio on cellular`, async ({ page }) => {
    await serveTestAudio(page);
    await openTestShow(page);
    const add = () => chooseEpisodeAction(page, "朝のエピソード");
    await add();
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "ダウンロード済み", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "再生", exact: true }).click();
    await page.locator("audio").evaluate((audio: HTMLAudioElement) => {
      audio.currentTime = audio.duration - 0.1;
    });
    await expect(page.locator("audio")).toHaveCount(0);
    await page.getByRole("button", { name: "番組", exact: true }).click();
    await page.evaluate(async (condition) => {
      const cache = await caches.open("podcast-player:audio:v1");
      const [key] = await cache.keys();
      const id = new URL(key.url).searchParams.get("episode");
      const storageKey = "podcast-player:audio-retention:v1";
      const deadlines = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      if (!id || !(deadlines[id] > Date.now()))
        throw new Error("Expected retained audio");
      if (condition === "missing") await cache.delete(key);
      else
        localStorage.setItem(
          storageKey,
          JSON.stringify({ [id]: Date.now() - 1 }),
        );
    }, condition);
    await reportCellular(page);
    if (!(await actions(page).isVisible()))
      await page.locator(".show-summary").click();
    await add();
    await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
      "WiFiに接続してください",
    );
    await expect(actions(page)).toBeVisible();
  });
}

test("blocks playlist additions on a reported cellular connection", async ({
  page,
}) => {
  await openTestShow(page);
  await reportCellular(page);
  await chooseEpisodeAction(page, "朝のエピソード");
  await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
    "WiFiに接続してください",
  );
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "プレイリスト", exact: true })
      .locator(".episode-row"),
  ).toHaveCount(0);
});

test("removing another episode from the show on cellular keeps playback running", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await serveTestAudio(page);
  await openTestShow(page);
  const morning = "朝のエピソード";
  const evening = "夕方のエピソード";
  await chooseEpisodeAction(page, morning);
  await chooseEpisodeAction(page, evening);
  await expect(page.getByRole("img", { name: "ダウンロード済み" })).toHaveCount(
    2,
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("再生").click();
  const audio = page.locator("audio");
  const position = () =>
    audio.evaluate((media: HTMLAudioElement) => media.currentTime);
  await expect.poll(position).toBeGreaterThan(0.2);
  const source = await audio.getAttribute("src");
  await reportCellular(page);
  await chooseEpisodeAction(page, evening, `プレイリストから削除: ${evening}`);
  await expect(page.getByRole("dialog")).toContainText(evening);
  await button("削除").click();
  await expect(page.getByText("プレイリストから削除しました。")).toBeVisible();
  const afterRemoval = await position();
  await expect.poll(position).toBeGreaterThan(afterRemoval + 0.2);
  expect(await audio.getAttribute("src")).toBe(source);
  await chooseEpisodeAction(page, evening);
  await expect(page.getByText("WiFiに接続してください")).toBeVisible();
  await button("プレイリスト").click();
  await expect(page.locator(".playlist li strong")).toHaveText([morning]);
  await expect(audio).toHaveJSProperty("paused", false);
});

test("closes the player when the selected episode is removed while paused", async ({
  page,
}) => {
  await serveTestAudio(page);
  await openTestShow(page);
  await chooseEpisodeAction(page, "朝のエピソード");
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const playlist = page.getByRole("region", {
    name: "プレイリスト",
    exact: true,
  });
  await expect(
    playlist.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toBeVisible();
  await playlist.getByRole("button", { name: /^朝のエピソード/ }).click();
  const player = page.getByRole("region", { name: "プレイヤー" });
  await player.getByRole("button", { name: "一時停止", exact: true }).click();
  await expect(
    player.getByRole("button", { name: "再生", exact: true }),
  ).toBeVisible();
  await expect(player.locator("audio")).toHaveJSProperty("paused", true);
  const remove = playlist.getByRole("button", {
    name: "プレイリストから削除: 朝のエピソード",
    exact: true,
  });
  const confirmation = page.getByRole("dialog", {
    name: "削除して良いですか？",
  });
  await actions(page).press("Enter");
  await remove.click();
  await expect(confirmation).toContainText("朝のエピソード");
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  await expect(actions(page)).toBeFocused();
  await expect(player.locator("audio")).toHaveJSProperty("paused", true);
  await actions(page).press("Enter");
  await remove.click();
  await confirmation.getByRole("button", { name: "削除", exact: true }).click();
  await expect(player).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "新着", exact: true }),
  ).toBeVisible();
  await expect(player).toHaveCount(0);
});

test("rejects partial ranges returned with HTTP 200 before caching", async ({
  page,
}) => {
  const partial = {
    status: 200,
    headers: {
      "content-range": `bytes 0-${wave.length - 1}/${wave.length * 2}`,
    },
    contentType: "audio/wav",
    body: wave,
  };
  await page.route("**/test-audio.wav", (route) => route.fulfill(partial));
  await page.route("**/api/podcast-audio", (route) => route.fulfill(partial));
  await openTestShow(page);
  await chooseEpisodeAction(page, "朝のエピソード");
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      async () =>
        (await (await caches.open("podcast-player:audio:v1")).keys()).length,
    ),
  ).toBe(0);
});

test.describe("playlist download controls", () => {
  test.use({ hasTouch: true });
  test("keeps the episode queued after a short relay 200 and retries only its audio", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.route("**/test-audio.wav", (r) => r.abort());
    let attempts = 0;
    await page.route("**/api/podcast-audio", (r) =>
      r.fulfill({
        status: 200,
        contentType: "audio/wav",
        headers: { "x-podcast-audio-bytes": String(wave.length) },
        body:
          ++attempts <= 2
            ? wave.subarray(0, Math.floor(wave.length / 2))
            : wave,
      }),
    );
    await openTestShow(page);
    await page.locator(".player-detail-toggle").click();
    await chooseEpisodeAction(page, "朝のエピソード");
    const play = page.getByRole("button", { name: "再生", exact: true });
    await expect(
      page.locator(".player").getByText("音声を再ダウンロード"),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    const trigger = actions(page);
    const retry = redownload(page);
    const failed = page.getByRole("img", {
      name: "ダウンロードできませんでした",
    });
    await expect(failed).toBeVisible();
    await trigger.press("Enter");
    await expect(retry).toBeVisible();
    await expect(play).toBeDisabled();
    await expect(page.locator("audio")).not.toHaveAttribute("src", /.+/);
    expect(
      await page.evaluate(
        async () =>
          (await (await caches.open("podcast-player:audio:v1")).keys()).length,
      ),
    ).toBe(0);

    await retry.press("Enter");
    await expect.poll(() => attempts).toBe(2);
    await expect(failed).toBeVisible();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/podcast-audio",
      async (route) => {
        await gate;
        await route.fallback();
      },
      { times: 1 },
    );
    await trigger.tap();
    await retry.tap();
    try {
      await trigger.tap();
      await expect(retry).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("img", { name: "ダウンロード中" }),
      ).toBeVisible();
    } finally {
      release();
    }
    const ready = page.getByRole("img", {
      name: "ダウンロード済み",
      exact: true,
    });
    await expect(ready).toBeVisible();
    await expect(retry).toHaveCount(0);
    const box = await trigger.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    await trigger.tap();
    await retry.tap();
    await page.getByRole("button", { name: "キャンセル" }).click();
    await expect(page.locator("audio")).toHaveJSProperty("paused", true);
    expect(attempts).toBe(3);
    await play.click();
    await expect
      .poll(() =>
        page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime),
      )
      .toBeGreaterThan(0.1);
    await trigger.tap();
    await retry.tap();
    await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
      "先に再生を一時停止してください。",
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "一時停止", exact: true }).click();
    await trigger.press("Enter");
    await retry.press("Enter");

    await page
      .getByRole("button", { name: "再ダウンロード", exact: true })
      .click();
    await expect(play).toBeEnabled();
    await expect
      .poll(() =>
        page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime),
      )
      .toBeGreaterThan(0.1);
    expect(attempts).toBe(4);
    await page
      .getByRole("button", { name: "プレイリスト", exact: true })
      .click();
    await expect(page.locator("li strong")).toHaveText(["朝のエピソード"]);
  });
});

test("resumes a previously completed episode after pause and reload without clearing played", async ({
  page,
}) => {
  await serveTestAudio(page);
  await openTestShow(page);
  const add = () => chooseEpisodeAction(page, "朝のエピソード");
  const play = page.getByRole("button", { name: "再生", exact: true });
  const pause = page.getByRole("button", { name: "一時停止", exact: true });
  const audio = page.locator("audio");
  const position = () => audio.evaluate((a: HTMLAudioElement) => a.currentTime);
  const history = () =>
    page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}");
      return Object.values(s.episodes)[0] as {
        played: boolean;
        position: number;
      };
    });
  await add();
  await play.click();
  await expect.poll(position).toBeGreaterThan(0);
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.2;
  });
  await expect(audio).toHaveCount(0);
  expect(await history()).toEqual({ played: true, position: 0 });
  await add();
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const row = page.locator(".playlist .episode");
  await expect(
    page.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toBeVisible();
  await row.click();
  await expect.poll(position).toBeGreaterThan(1.1);
  for (const start of [play, row]) {
    await pause.click();
    const stopped = await position();
    await expect.poll(history).toEqual({ played: true, position: stopped });
    await page.reload();
    await expect(play).toBeEnabled();
    // Chromium can truncate a restored seek by one microsecond (2.088681 → 2.088680).
    await expect.poll(history).toMatchObject({ played: true });
    const restored = (await history()).position;
    expect([stopped, Math.trunc(stopped * 1e6) / 1e6]).toContain(restored);
    await start.click();
    await expect.poll(history).toMatchObject({ played: true });
    await expect.poll(position, { intervals: [50] }).toBeGreaterThan(stopped);
    await expect(page.locator(".playlist .episode")).toHaveCount(1);
  }
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.2;
  });
  await expect(audio).toHaveCount(0);
  expect(await history()).toEqual({ played: true, position: 0 });
});

test("retrying a different row respects cellular limits and does not select it", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/test-audio.wav", (r) => {
    attempts++;
    return r.abort();
  });
  await page.route("**/api/podcast-audio", (r) => r.fulfill({ status: 502 }));
  await openTestShow(page);
  await chooseEpisodeAction(page, "夕方のエピソード");
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const trigger = actions(page, "夕方のエピソード");
  const retry = redownload(page);
  await expect(
    page.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  await reportCellular(page);
  await trigger.click();
  await retry.click();
  await expect(page.getByRole("status", { name: "操作結果" })).toHaveText(
    "WiFiに接続してください",
  );
  expect(attempts).toBe(1);
  await page.evaluate(() =>
    Object.assign(
      (navigator as Navigator & { connection: object }).connection,
      { type: "wifi" },
    ),
  );
  await serveTestAudio(page);
  await trigger.click();
  await retry.click();
  await expect(
    page.getByRole("img", { name: "ダウンロード済み", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".player h2")).toHaveText("朝のエピソード");
  await expect(page.locator("audio")).toHaveJSProperty("paused", true);
});

test("a failed replacement keeps the old file and does not interrupt another episode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await serveTestAudio(page);
  await openTestShow(page);
  for (const title of ["朝のエピソード", "夕方のエピソード"]) {
    await chooseEpisodeAction(page, title);
  }
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  const ready = page.getByRole("img", {
    name: "ダウンロード済み",
    exact: true,
  });
  await expect(ready).toHaveCount(2);
  await page.getByRole("button", { name: "再生", exact: true }).click();
  const time = () =>
    page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime);
  await expect.poll(time).toBeGreaterThan(0);
  const before = await time();
  await page.route("**/test-audio.wav", (r) => r.abort());
  await page.route("**/api/podcast-audio", (r) => r.fulfill({ status: 502 }));
  await expect(
    page.locator(".playlist .episode-actions [role=img]"),
  ).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await actions(page, "夕方のエピソード").click();
  await expect(page.locator(".playlist li strong")).toHaveText([
    "朝のエピソード",
    "夕方のエピソード",
  ]);
  await redownload(page).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("夕方のエピソード");
  await dialog
    .getByRole("button", { name: "再ダウンロード", exact: true })
    .click();
  await expect(
    page.getByRole("img", {
      name: "ダウンロードできませんでした",
    }),
  ).toBeVisible();
  await expect(page.locator(".player h2")).toHaveText("朝のエピソード");
  await expect(page.locator("audio")).toHaveJSProperty("paused", false);
  await expect.poll(time).toBeGreaterThan(before);
  await page.reload();
  await expect(ready).toHaveCount(2);
});

test("stops once at the end offline and leaves the next saved episode playable", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await serveTestAudio(page);
  await openTestShow(page);
  for (const title of ["朝のエピソード", "夕方のエピソード"])
    await chooseEpisodeAction(page, title);
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(page.getByRole("img", { name: "ダウンロード済み" })).toHaveCount(
    2,
  );
  await context.setOffline(true);

  const player = page.getByRole("region", { name: "プレイヤー" });
  const details = player.getByRole("heading").getByRole("button");
  const stop = player.getByRole("button", { name: "エピソード終了時停止" });
  const audio = player.locator("audio");
  await player.getByRole("button", { name: "再生", exact: true }).click();
  await expect(stop).toBeHidden();
  await details.click();
  await expect(audio).toHaveJSProperty("duration", 24);
  await stop.click();
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await expect(audio).toHaveJSProperty("paused", false);
  await audio.evaluate((media: HTMLAudioElement) => {
    media.currentTime = media.duration - 0.25;
  });
  await expect(player).toHaveCount(0);
  await expect(page.locator(".playlist li strong")).toHaveText([
    "夕方のエピソード",
  ]);
  const morning = JSON.stringify([
    new URL("/test-show.xml", page.url()).href,
    "0",
  ]);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("podcast-player:v1") ?? "{}"),
    ),
  ).toEqual({
    episodeId: "",
    episodes: { [morning]: { position: 0, played: true } },
  });
  await page
    .locator(".playlist")
    .getByRole("button", { name: /^夕方のエピソード/ })
    .click();
  await details.click();
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  await expect(audio).toHaveAttribute("src", /^blob:/);
  await expect(audio).toHaveJSProperty("paused", false);
});

test("reopens and reloads the saved playlist offline and advances to the next blob", async ({
  page,
  context,
}) => {
  await serveTestAudio(page);
  await openTestShow(page);
  const titles = ["朝のエピソード", "夕方のエピソード"];
  for (const title of titles) await chooseEpisodeAction(page, title);
  await page.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(page.getByRole("img", { name: "ダウンロード済み" })).toHaveCount(
    2,
  );
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.close();

  await context.setOffline(true);
  const tab = await context.newPage();
  await tab.setViewportSize({ width: 390, height: 780 });
  const rows = tab.locator(".playlist li strong");
  expect((await tab.goto("/"))?.fromServiceWorker()).toBe(true);
  await expect(rows).toHaveText(titles);
  expect((await tab.reload())?.fromServiceWorker()).toBe(true);
  await expect(rows).toHaveText(titles);
  await tab
    .locator(".playlist")
    .getByRole("button", { name: /^朝のエピソード/ })
    .click();
  const audio = tab.locator("audio");
  const position = () => audio.evaluate((a: HTMLAudioElement) => a.currentTime);
  await expect(audio).toHaveAttribute("src", /^blob:/);
  await expect.poll(position).toBeGreaterThan(0.3);
  const first = await audio.getAttribute("src");
  await tab.locator(".player h2 button").click();
  const stop = tab.getByRole("button", { name: "エピソード終了時停止" });
  await stop.click();
  await stop.click();
  await expect(stop).toHaveAttribute("aria-pressed", "false");
  await audio.evaluate((a: HTMLAudioElement) => {
    a.currentTime = a.duration - 0.2;
  });
  await expect(rows).toHaveText([titles[1]]);
  await expect(audio).not.toHaveAttribute("src", first ?? "");
  await expect(audio).toHaveAttribute("src", /^blob:/);
  const start = await position();
  await expect.poll(position).toBeGreaterThan(start + 0.3);
});

test("offline startup keeps the last feed and marks missing audio unavailable", async ({
  page,
  context,
}) => {
  await page.route("**/test-audio.wav", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.route("**/api/podcast-audio", (route) =>
    route.fulfill({ status: 503 }),
  );
  await openTestShow(page);
  await chooseEpisodeAction(page, "朝のエピソード");
  await expect(
    page.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.close();
  await context.setOffline(true);
  const tab = await context.newPage();
  await tab.clock.setFixedTime(Date.now() + 3600001);
  await tab.goto("/");
  await expect(tab.getByRole("alert")).toContainText("前回の一覧");
  await expect(tab.locator(".show-summary")).toContainText("テスト番組");
  await tab.getByRole("button", { name: "プレイリスト", exact: true }).click();
  await expect(tab.locator(".playlist li strong")).toHaveText([
    "朝のエピソード",
  ]);
  await expect(
    tab.getByRole("img", { name: "ダウンロードできませんでした" }),
  ).toBeVisible();
  await expect(
    tab.getByRole("button", { name: "再生", exact: true }),
  ).toBeDisabled();
});
