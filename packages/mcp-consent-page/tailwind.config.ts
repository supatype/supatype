import type { Config } from "tailwindcss"

const config: Config = {
  // The page follows the visitor's colour scheme: there is nothing here to toggle a class.
  darkMode: "media",
  // McpConsent and the primitives it is built from carry their Tailwind classes in their built output.
  content: ["./index.html", "./src/**/*.{ts,tsx}", "../react/dist/McpConsent.js", "../ui/dist/**/*.js"],
}

export default config
