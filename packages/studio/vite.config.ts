/// <reference types="vitest/config" />
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "path"

const isLibBuild = process.env.BUILD_MODE === "lib"

export default defineConfig({
  plugins: [react()],
  root: ".",
  // @supatype/react, @supatype/ui and @supatype/editor are built against their own React and
  // Lexical; one copy of each must serve all, or a Lexical hook runs against a second React.
  resolve: { dedupe: ["react", "react-dom", "react/jsx-runtime", "lexical", "@lexical/react", "@lexical/rich-text", "@lexical/list", "@lexical/link", "@lexical/selection", "@lexical/markdown", "@lexical/code-core", "@lexical/table", "@lexical/utils"] },
  // Lexical reaches the tests through @supatype/editor, which has its own copy bound to its own
  // React. Run it through Vite, so the dedupe above gives it this package's React too.
  test: { server: { deps: { inline: [/[\\/]@lexical[\\/]/, /[\\/]lexical[\\/]/] } } },
  base: process.env.VITE_BASE_PATH ?? "/",
  test: {
    // The 5s default is too tight for the paging tests (auth users, storage list, realtime clients):
    // each takes about 1s alone, but 5s to 7s when the full suite runs on half the cores, and they
    // failed as timeouts there. 30s matches the CLI, schema-extract and storage packages.
    testTimeout: 30_000,
  },
  build: isLibBuild
    ? {
        // Library build: consumable package for cloud studio / other hosts
        lib: {
          entry: resolve(__dirname, "src/index.ts"),
          formats: ["es"],
          fileName: "index",
        },
        outDir: "dist",
        emptyOutDir: true,
        rollupOptions: {
          external: [
            "react",
            "react-dom",
            "react/jsx-runtime",
            "react-router-dom",
            "@supatype/client",
          ],
        },
      }
    : {
        // App build: standalone SPA for self-hosted deployments
        outDir: "dist-app",
        emptyOutDir: true,
      },
  server: {
    port: 3002,
    open: false,
    // Docker Compose dev: Kong proxies with Host: host.docker.internal
    host: true,
    allowedHosts: ["host.docker.internal", "localhost", "127.0.0.1"],
    // When SUPATYPE_PROXY_TARGET is set (injected by `supatype dev`), forward all
    // API paths to the backend server-side so the browser sees same-origin requests
    // and CORS is never triggered, regardless of the server's CORS policy.
    proxy: process.env.SUPATYPE_PROXY_TARGET
      ? {
          "/studio-config": { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/studio/proxy":  { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/auth/":         { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          // Go auth server: REST/GraphQL config + database credential status (Settings → Database)
          "/admin":         { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/rest":          { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/graphql":       { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/storage":       { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/functions":     { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/sql":           { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true },
          "/realtime":      { target: process.env.SUPATYPE_PROXY_TARGET, changeOrigin: true, ws: true },
        }
      : {},
  },
})
