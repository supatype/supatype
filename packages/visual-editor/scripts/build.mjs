// Bundles the protocol in from @supatype/client/bindings, so no output has a runtime dependency on it.
// dist/index.js is the ESM module for npm; dist/bridge.js is the IIFE a page loads with a script tag;
// dist/drafts.js is the IIFE the app builder's preview loads before it, to read what is saved and not published.
// dist/rich-text.js is the lazy ESM module the bridge imports when editing starts, with React, Lexical
// and the editor bundled in, since a customer's page has none of them. dist/pick.js is the IIFE
// The app builder's preview loads first, so that a person can point at a part of the page and ask about it.
// BRIDGE_OUT_DIR redirects the output, so the size test can build the real thing without touching dist.
import { readFile } from "node:fs/promises"
import { build } from "esbuild"

const out = process.env.BRIDGE_OUT_DIR ?? "dist"
const shared = { bundle: true, target: "es2020", minify: true, legalComments: "none", logLevel: "warning" }
/** The lazy module's own package entry: left as an import, never bundled into the files that load it. */
const lazy = ["@supatype/visual-editor/rich-text"]

/** Lets `import css from "./file.css?raw"` read the file as text, as the test runner does. */
const rawText = {
  name: "raw-text",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, async (args) => {
      const resolved = await b.resolve(args.path.replace(/\?raw$/, ""), { resolveDir: args.resolveDir, kind: args.kind })
      return resolved.errors.length > 0 ? { errors: resolved.errors } : { path: resolved.path, namespace: "raw-text" }
    })
    b.onLoad({ filter: /.*/, namespace: "raw-text" }, async (args) => ({ contents: await readFile(args.path, "utf8"), loader: "text" }))
  },
}

// Not minified: a site's own bundler does that, and it needs the comments on the loader's import().
await build({ ...shared, minify: false, entryPoints: ["src/index.ts"], outfile: `${out}/index.js`, format: "esm", external: lazy })
await build({ ...shared, entryPoints: ["src/auto.ts"], outfile: `${out}/bridge.js`, format: "iife", external: lazy })
await build({ ...shared, entryPoints: ["src/drafts-auto.ts"], outfile: `${out}/drafts.js`, format: "iife" })
await build({ ...shared, entryPoints: ["src/pick-auto.ts"], outfile: `${out}/pick.js`, format: "iife" })
await build({
  ...shared,
  entryPoints: ["src/rich-text/index.ts"],
  outfile: `${out}/rich-text.js`,
  format: "esm",
  jsx: "automatic",
  plugins: [rawText],
  define: { "process.env.NODE_ENV": '"production"' },
})
