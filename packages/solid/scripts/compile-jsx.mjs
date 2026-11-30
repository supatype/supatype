// tsc compiles the package with `jsx: preserve`, so McpConsent comes out as dist/McpConsent.jsx, still
// Solid JSX. A Solid library ships that JSX under the `solid` condition (so an app's own Solid
// compiler builds it for its target) and also the two compiled builds for apps that do not:
//
//   dist/index.js         the DOM build, for the browser and the default
//   dist/server/index.js  the server build, for Node (SolidStart, renderToString)
//   dist/solid/index.js   the JSX source, for the `solid` condition
//
// Only the entry and McpConsent differ per build; every other module is plain JavaScript shared from dist.
import { transformAsync } from "@babel/core"
import presetSolid from "babel-preset-solid"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"

const dist = "dist"
const jsx = `${dist}/McpConsent.jsx`

async function compile(generate) {
  const result = await transformAsync(readFileSync(jsx, "utf8"), {
    filename: jsx,
    babelrc: false,
    configFile: false,
    presets: [[presetSolid, { generate, hydratable: generate === "ssr" }]],
    sourceMaps: false,
  })
  if (result === null || result.code == null) throw new Error(`babel produced no output for ${jsx} (${generate})`)
  return result.code
}

/** The entry, rewritten to sit in `dir`: shared modules from `../`, McpConsent from `./McpConsent<ext>`. */
function entryFor(entry, ext) {
  return entry
    .replace(/(from\s+")\.\/McpConsent\.js(")/g, `$1./McpConsent${ext}$2`)
    .replace(/(from\s+")\.\/((?!McpConsent)[^"]+)(")/g, "$1../$2$3")
}

const entry = readFileSync(`${dist}/index.js`, "utf8")
for (const dir of ["server", "solid"]) mkdirSync(`${dist}/${dir}`, { recursive: true })

writeFileSync(`${dist}/McpConsent.js`, await compile("dom"))
writeFileSync(`${dist}/server/McpConsent.js`, await compile("ssr"))
writeFileSync(`${dist}/server/index.js`, entryFor(entry, ".js"))
copyFileSync(jsx, `${dist}/solid/McpConsent.jsx`)
writeFileSync(`${dist}/solid/index.js`, entryFor(entry, ".jsx"))
