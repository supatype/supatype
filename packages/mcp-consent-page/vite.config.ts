import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

/**
 * The page is served by the auth server at `/auth/v1/oauth/consent`, with its files under
 * `/auth/v1/oauth/consent/`, so the assets are named by that absolute path: the page's own address
 * has no trailing slash and a relative one would resolve a level too high.
 */
export const BASE = "/auth/v1/oauth/consent/"

export default defineConfig({
  plugins: [react()],
  base: BASE,
  // One copy of React serves this page, @supatype/react and @supatype/ui (each is built against its own).
  resolve: { dedupe: ["react", "react-dom", "react/jsx-runtime"] },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // The auth server answers with a CSP that allows scripts and styles from itself only: no inline
    // style, no data: URL for a script, and no inline polyfill.
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
  },
})
