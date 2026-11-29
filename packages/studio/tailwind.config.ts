import type { Config } from "tailwindcss"
import studioPreset from "./tailwind.preset.js"

const config: Config = {
  presets: [studioPreset],
  // McpConsent and the primitives it is built from are written with Tailwind classes in their built output.
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../react/dist/McpConsent.js", "../ui/dist/**/*.js"],
}

export default config
