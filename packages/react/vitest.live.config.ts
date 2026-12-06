import { defineConfig } from "vitest/config"

// The checks that need a running stack. `tests/e2e/masking/specs/08-react-withheld.spec.ts` runs them,
// after it has brought up the stack, seeded it and signed three people in. The ordinary run
// (`vitest.config.ts`) does not pick them up: they end in `.live.tsx`, not `.test.tsx`.
export default defineConfig({
  resolve: { dedupe: ["react", "react/jsx-runtime", "react-dom"] },
  test: { include: ["tests/live/**/*.live.tsx"], testTimeout: 60_000, hookTimeout: 60_000, maxWorkers: 1 },
})
