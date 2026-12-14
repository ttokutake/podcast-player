import type { Page } from "@playwright/test";

const size = 16000 * 24 * 2;
export const wave = Buffer.alloc(44 + size);
wave.write("RIFF", 0);
wave.writeUInt32LE(wave.length - 8, 4);
wave.write("WAVEfmt ", 8);
wave.writeUInt32LE(16, 16);
wave.writeUInt16LE(1, 20);
wave.writeUInt16LE(1, 22);
wave.writeUInt32LE(16000, 24);
wave.writeUInt32LE(32000, 28);
wave.writeUInt16LE(2, 32);
wave.writeUInt16LE(16, 34);
wave.write("data", 36);
wave.writeUInt32LE(size, 40);

export async function serveTestAudio(page: Page) {
  await page.route("**/test-audio.wav", async (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(
      route.request().headers().range ?? "",
    );
    const headers: Record<string, string> = { "accept-ranges": "bytes" };
    if (!range) {
      await route.fulfill({ contentType: "audio/wav", headers, body: wave });
      return;
    }
    const start = Number(range[1]);
    const end = range[2]
      ? Math.min(Number(range[2]), wave.length - 1)
      : wave.length - 1;
    headers["content-range"] = `bytes ${start}-${end}/${wave.length}`;
    await route.fulfill({
      status: 206,
      contentType: "audio/wav",
      headers,
      body: wave.subarray(start, end + 1),
    });
  });
}
