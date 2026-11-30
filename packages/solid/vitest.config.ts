import { defineConfig } from "vitest/config"

// The component suite runs in a DOM, so Solid must resolve its browser build there.
export default defineConfig({
  resolve: { conditions: ["browser"] },
  test: { server: { deps: { inline: [/solid-js/] } } },
})
