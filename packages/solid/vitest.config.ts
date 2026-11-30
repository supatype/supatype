import solid from "vite-plugin-solid"
import { defineConfig } from "vitest/config"

// The component suite runs in a DOM, so Solid must resolve its browser build there, and the plugin
// compiles McpConsent's JSX for it.
export default defineConfig({
  plugins: [solid({ hot: false })],
  resolve: { conditions: ["browser"] },
  test: { server: { deps: { inline: [/solid-js/] } } },
})
