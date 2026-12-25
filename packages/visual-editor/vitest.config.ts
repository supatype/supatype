import { defineConfig } from "vitest/config"

export default defineConfig({
  // Rich text ships its stylesheets as text (`?raw`); the runner must hand over the real file for them, not an empty one.
  test: { include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"], css: { include: [/.+/] } },
})
