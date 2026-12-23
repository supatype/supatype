import { defineConfig, devices } from "@playwright/test"

/** Visual editing in a real browser: the page side of typing on the customer's site. No stack needed. */
export default defineConfig({
  testDir: "./specs",
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
})
