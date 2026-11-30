import { defineConfig } from "vitest/config"

// @supatype/ui is built against its own React; the tests render with this package's, so both
// must resolve to one copy or an element made by one is rejected by the other's renderer.
export default defineConfig({
  resolve: { dedupe: ["react", "react/jsx-runtime", "react-dom"] },
})
