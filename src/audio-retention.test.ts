import { afterEach, expect, it, vi } from "vitest";
import { createAudioRetention } from "./audio-retention";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sets thirty minutes from each completion without shortening existing deadlines", () => {
  vi.useFakeTimers();
  const start = Date.now();
  let saved = JSON.stringify({ legacy: start + 3_600_000 });
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      saved = value;
    },
  });
  const retention = createAudioRetention();
  retention.retain("first");
  vi.advanceTimersByTime(60_000);
  retention.retain("second");
  expect(Object.fromEntries(createAudioRetention().read())).toEqual({
    legacy: start + 3_600_000,
    first: start + 1_800_000,
    second: start + 1_860_000,
  });
});
