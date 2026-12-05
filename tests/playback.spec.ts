import { expect, test } from "@playwright/test";

test("plays audio and restores each episode's position", async ({ page }) => {
  await page.goto("/");
  const slider = page.getByRole("slider", { name: "再生位置" });
  await expect(slider).toBeEnabled();
  await page.getByRole("button", { name: "再生", exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator("audio")
        .evaluate((audio) => (audio as HTMLAudioElement).currentTime),
    )
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "一時停止" }).click();
  await slider.focus();
  await slider.press("Home");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("0.1");
  await page.getByRole("button", { name: /夕方のサウンドチェック/ }).click();
  await expect(slider).toBeEnabled();
  await slider.focus();
  await slider.press("ArrowRight");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("0.2");
  await page.reload();
  await expect(slider).toHaveValue("0.2");
  await page.getByRole("button", { name: /朝のサウンドチェック/ }).click();
  await expect(slider).toHaveValue("0.1");
});

test("shows a retry action when the audio request fails", async ({ page }) => {
  await page.route("**/audio/morning.wav", (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "音声を読み込めませんでした",
  );
  await page.unroute("**/audio/morning.wav");
  await page.getByRole("button", { name: "再試行" }).click();
  await expect(page.getByRole("slider")).toBeEnabled();
});
