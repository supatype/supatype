import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "path"
import base from "./vite.config.js"

/**
 * Builds the Galley demo as a standalone page (demo.html) into dist-demo/, with relative asset
 * paths so a host can serve it from any folder and frame it. It reuses the app build's React and
 * Lexical dedupe, so the page runs one copy of each.
 */
export default defineConfig({
  plugins: [react()],
  root: ".",
  resolve: base.resolve ?? {},
  base: "./",
  // The demo page needs none of the app's public files (config.js, the favicon).
  publicDir: false,
  build: {
    outDir: "dist-demo",
    emptyOutDir: true,
    rollupOptions: { input: resolve(__dirname, "demo.html") },
  },
})
