import { once } from "node:events";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { build } from "vite";

test("Wrangler uses the tested relay Worker and built site", () => {
  const { main, assets } = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  expect(realpathSync(main)).toBe(realpathSync("server/worker.ts"));
  expect(realpathSync(assets.directory)).toBe(realpathSync("dist"));
});

// A service worker update needs two real builds at the same origin.
test("one normal reload takes a newly discovered or waiting build, only in the requesting tab", async ({
  page,
  context,
}) => {
  const original = new Map<string, string | Uint8Array>();
  for (const file of [
    "index.html",
    "sw.js",
    ...readdirSync("dist/assets").map((name) => `assets/${name}`),
  ]) {
    original.set(file, readFileSync(`dist/${file}`));
  }
  const next = new Map<string, string | Uint8Array>();
  await build({
    logLevel: "silent",
    build: { write: false },
    plugins: [
      {
        name: "test-release",
        transformIndexHtml(html) {
          return html.replace("Podcast Player", "Updated Player");
        },
        generateBundle: {
          order: "post",
          handler(_, bundle) {
            for (const file of Object.values(bundle)) {
              next.set(
                file.fileName,
                file.type === "chunk" ? file.code : file.source,
              );
            }
          },
        },
      },
    ],
  });
  let release = original;
  const server = createServer((req, res) => {
    const path = req.url?.slice(1) || "index.html";
    const body = release.get(path);
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Type",
      path.endsWith(".js")
        ? "text/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : "text/html; charset=utf-8",
    );
    res.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Missing test server address");
    const url = `http://127.0.0.1:${address.port}/`;
    await page.goto(url);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const other = await context.newPage();
    await other.goto(url);
    await expect(other.getByRole("navigation")).toBeVisible();
    let navigations = 0;
    page.on("framenavigated", () => {
      navigations++;
    });
    release = next;
    await page.reload();
    await expect(page).toHaveTitle("Updated Player");
    await expect(page.getByRole("navigation")).toBeVisible();
    expect(navigations).toBe(2);
    await expect(other).toHaveTitle("Podcast Player");
    release = original;
    await context.setOffline(true);
    await context.setOffline(false);
    await page.waitForFunction(
      async () => !!(await navigator.serviceWorker.ready).waiting,
    );
    await expect(page).toHaveTitle("Updated Player");
    await page.reload();
    await expect(page).toHaveTitle("Podcast Player");
    await expect(page.getByRole("navigation")).toBeVisible();
    expect(navigations).toBe(4);
    await page.reload();
    await expect(page.getByRole("navigation")).toBeVisible();
    expect(navigations).toBe(5);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
