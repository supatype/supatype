// tsc compiles the package with `jsx: preserve`, so McpConsent comes out as dist/McpConsent.jsx, still
// Solid JSX. A Solid library ships that JSX under the `solid` condition (so an app's own Solid
// compiler builds it for its target) and also the two compiled builds for apps that do not:
//
//   dist/index.js         the DOM build, for the browser and the default
//   dist/server/index.js  the server build, for Node (SolidStart, renderToString)
//   dist/solid/index.js   the JSX source, for the `solid` condition
//
// Only the entry and the components (the .tsx files) differ per build; every other module is plain JavaScript shared from dist.
import { transformAsync } from "@babel/core"
import presetSolid from "babel-preset-solid"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"

const dist = "dist"
// Every component written in Solid JSX. Add a new one here.
const components = ["ConnectedApps", "McpConsent"]

async function compile(component, generate) {
  const jsx = `${dist}/${component}.jsx`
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

/** The entry, rewritten to sit in `dir`: shared modules from `../`, each component from `./<name><ext>`. */
function entryFor(entry, ext) {
  const names = components.join("|")
  const component = new RegExp(String.raw`(from\s+")\./(${names})\.js(")`, "g")
  const shared = new RegExp(String.raw`(from\s+")\./((?!(?:${names})\.jsx?")[^"]+)(")`, "g")
  return entry.replace(component, `$1./$2${ext}$3`).replace(shared, "$1../$2$3")
}

const entry = readFileSync(`${dist}/index.js`, "utf8")
for (const dir of ["server", "solid"]) mkdirSync(`${dist}/${dir}`, { recursive: true })

for (const component of components) {
  writeFileSync(`${dist}/${component}.js`, await compile(component, "dom"))
  writeFileSync(`${dist}/server/${component}.js`, await compile(component, "ssr"))
  copyFileSync(`${dist}/${component}.jsx`, `${dist}/solid/${component}.jsx`)
}
writeFileSync(`${dist}/server/index.js`, entryFor(entry, ".js"))
writeFileSync(`${dist}/solid/index.js`, entryFor(entry, ".jsx"))
