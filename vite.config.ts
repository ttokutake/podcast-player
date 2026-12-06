import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { localRelay } from "./server/local-relay.ts";

export default defineConfig({
  plugins: [react(), localRelay()],
});
