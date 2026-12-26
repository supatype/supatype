import { resolve } from "node:path"
import { defineConfig, devices } from "@playwright/test"
import { SITE, SITE_PORT, STUDIO } from "./page/ports.js"

/**
 * Visual editing in a real browser: typing in place, and rich text over the kitchen sink marketing
 * app. No stack needed. Build the packages first (`pnpm build`); this builds and serves the app.
 */
export default defineConfig({
  testDir: "./specs",
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec next build && pnpm exec next start -p ${SITE_PORT}`,
    cwd: resolve(import.meta.dirname, "../../../examples/kitchen-sink/apps/marketing"),
    url: `${SITE}/preview/test`,
    env: { NEXT_PUBLIC_SUPATYPE_STUDIO_ORIGIN: STUDIO },
    timeout: 600_000,
    reuseExistingServer: process.env["CI"] === undefined,
  },
})
