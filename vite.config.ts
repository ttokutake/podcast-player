import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";
import { localRelay } from "./server/local-relay.ts";

export default defineConfig({
  plugins: [
    react(),
    localRelay(),
    {
      name: "offline-shell",
      apply: "build",
      enforce: "post",
      async generateBundle(_, bundle) {
        const files: Record<string, string> = {};
        for (const key of Object.keys(bundle).sort()) {
          const file = bundle[key];
          const path =
            file.fileName === "index.html" ? "/" : `/${file.fileName}`;
          if (path !== "/" && !/^\/assets\/.+\.(js|css)$/.test(path)) continue;
          const bytes = file.type === "chunk" ? file.code : file.source;
          files[path] = `sha256-${hash("sha256", bytes, "base64")}`;
        }
        if (!files["/"]) throw new Error("Missing offline entry");
        const url = new URL("./service-worker.ts", import.meta.url);
        const { code: worker } = await transformWithOxc(
          readFileSync(url, "utf8"),
          url.pathname,
          { sourcemap: false },
        );
        const version = hash("sha256", worker + JSON.stringify(files));
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: `self.shell = ${JSON.stringify({ version, files })};\n${worker}`,
        });
      },
    },
  ],
  test: {
    coverage: {
      include: ["src/**/*.{ts,tsx}", "server/**/*.ts"],
      exclude: ["**/*.test.ts"],
      reporter: ["text", "html"],
      thresholds: {
        // ブラウザの UI と React フックは Playwright で別途検証する。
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
