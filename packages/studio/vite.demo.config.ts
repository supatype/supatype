import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "path"
import base from "./vite.config.js"

/**
 * Builds the Galley demo (demo.html, and the sample site page demo-site.html) into dist-demo/, with relative asset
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
    // The illustration stays a file: inlined, it would fill the image block's address field.
    assetsInlineLimit: 0,
    // The editor, and the sample site page it frames in Page mode.
    rollupOptions: { input: { demo: resolve(__dirname, "demo.html"), site: resolve(__dirname, "demo-site.html") } },
  },
})
