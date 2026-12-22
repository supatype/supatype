// Bundles the protocol in from @supatype/client/bindings, so neither output has a runtime dependency.
// dist/index.js is the ESM module for npm; dist/bridge.js is the IIFE a page loads with a script tag.
// BRIDGE_OUT_DIR redirects the output, so the size test can build the real thing without touching dist.
import { build } from "esbuild"

const out = process.env.BRIDGE_OUT_DIR ?? "dist"
const shared = { bundle: true, target: "es2020", minify: true, legalComments: "none", logLevel: "warning" }

await build({ ...shared, entryPoints: ["src/index.ts"], outfile: `${out}/index.js`, format: "esm" })
await build({ ...shared, entryPoints: ["src/auto.ts"], outfile: `${out}/bridge.js`, format: "iife" })
