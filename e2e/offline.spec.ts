import { expect, test } from "@playwright/test";

test("rejects mixed builds and retires only older screen caches after a valid install", async ({
  page,
  context,
}) => {
  // Establish this origin without running the application.
  await page.goto("/sw.js");
  const old = "podcast-player:shell:old";
  const other = "other-app:v1";
  await page.evaluate(
    async (keys) => {
      for (const key of keys) await caches.open(key);
      const audio = await caches.open("podcast-player:audio:v1");
      await audio.put("/sentinel", new Response("preserved"));
    },
    [old, other],
  );

  let mismatched = false;
  await context.route("**/assets/*.css", async (route) => {
    if (!route.request().serviceWorker()) return route.continue();
    mismatched = true;
    await route.fulfill({
      contentType: "text/css",
      body: "/* different build */",
    });
  });
  await page.goto("/");
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect.poll(() => mismatched).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await navigator.serviceWorker.getRegistrations()).length,
      ),
    )
    .toBe(0);
  expect(await page.evaluate(() => caches.keys())).toContain(old);

  await context.unrouteAll({ behavior: "wait" });
  await page.reload();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => caches.keys()))
    .not.toContain(old);
  const keys = await page.evaluate(() => caches.keys());
  expect(keys).toContain(other);
  expect(
    await page.evaluate(async () => {
      const audio = await caches.open("podcast-player:audio:v1");
      return (await audio.match("/sentinel"))?.text();
    }),
  ).toBe("preserved");
});
