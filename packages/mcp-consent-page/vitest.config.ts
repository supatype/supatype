import { defineConfig } from "vitest/config"

// @supatype/react and @supatype/ui are built against their own React; the tests render with this
// package's, so all resolve to one copy.
export default defineConfig({
  resolve: { dedupe: ["react", "react-dom", "react/jsx-runtime"] },
})
