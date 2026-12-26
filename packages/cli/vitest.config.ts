import { defineConfig } from "vitest/config"

export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  test: {
    // Many tests here spawn the built CLI as a subprocess, so each one pays Node startup plus
    // the Ink and React import cost before it does any work. The 5s default leaves almost no
    // headroom, and CI runs `turbo run test`, which runs every package concurrently: the same
    // tests that take 1.2s alone take over 5s under that contention and fail as timeouts.
    // 90s sits above the 60s spawn timeout the subprocess tests set. With 30s, a test whose
    // `spawnSync` took 32s under load failed as a vitest timeout, so the spawn's own message,
    // which names contention, never got the chance to show.
    testTimeout: 90_000,
    hookTimeout: 30_000,
    // Every test file gets a home folder of its own, so no test writes into the real ~/.supatype.
    setupFiles: ["tests/support/isolated-home.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      // Spec for src/engine/* (platform, cache, verify, resolve, download), enable when Phase 0.5 modules land.
      "tests/engine-distribution.test.ts",
      // Packs the CLI and installs it with npm, so it needs the network: `pnpm test:packed`.
      "tests/packed/**",
    ],
  },
})
