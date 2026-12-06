import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { localRelay } from "./server/local-relay.ts";

export default defineConfig({
  plugins: [react(), localRelay()],
  test: {
    coverage: {
      include: ["src/**/*.{ts,tsx}", "server/**/*.ts"],
      exclude: ["**/*.test.ts"],
      reporter: ["text", "html"],
      thresholds: {
        // Playwright covers the browser UI and React hooks separately.
        "{server/**/*.ts,src/!(use-library|use-playback|downloads).ts}": {
          statements: 80,
          branches: 80,
          functions: 80,
          lines: 80,
        },
      },
    },
  },
});
