import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { puzzleCorpusPlugin } from "./scripts/vite-puzzle-plugin.ts";

export default defineConfig({
  base: process.env.VITE_BASE ?? "/",
  plugins: [puzzleCorpusPlugin(), tailwindcss(), solid()],
  build: {
    outDir: "build",
    emptyOutDir: true,
    target: "es2022",
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    css: {
      include: [/themes\.css\?raw$/],
    },
  },
});
