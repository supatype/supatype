import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const root = dirname(fileURLToPath(import.meta.url))

// The renderer is tested against stand-in components. The real react-native is Flow source that
// Vite cannot read, and nothing in a test needs a device.
export default defineConfig({
  resolve: {
    alias: { "react-native": resolve(root, "tests/mocks/react-native.ts") },
  },
})
