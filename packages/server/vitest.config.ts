import { defineConfig } from "vitest/config"

// The database suites share one schema, applied once, so they run one file at a time.
export default defineConfig({
  test: {
    globalSetup: ["./tests/global-setup.ts"],
    fileParallelism: false,
  },
})
