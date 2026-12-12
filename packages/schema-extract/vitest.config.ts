import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // The extractor tests build a TypeScript program, which is slow when every package runs at once.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
})
