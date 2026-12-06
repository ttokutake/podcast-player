import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { localAudioRelay } from "./server/local-audio.ts";
import { localFeedRelay } from "./server/local-feed.ts";

export default defineConfig({
  plugins: [react(), localAudioRelay(), localFeedRelay()],
});
