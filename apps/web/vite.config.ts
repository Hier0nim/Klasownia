import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

// Relative asset paths let the static build run under a self-hosted subdirectory.
export default defineConfig({
  base: "./",
  plugins: [solid()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
