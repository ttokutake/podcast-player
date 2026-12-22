import type { Page } from "@playwright/test";

export async function chooseEpisodeAction(
  page: Page,
  title: string,
  name = "プレイリストに追加",
) {
  await page
    .getByRole("button", { name: `エピソードの操作: ${title}`, exact: true })
    .click();
  await page.getByRole("button", { name, exact: true }).click();
}
