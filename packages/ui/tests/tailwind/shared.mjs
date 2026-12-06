// The classes of the fixture page and of the token table, compiled once per Tailwind version and
// shared by every test in the process.
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { renderedClassLists } from "./cases.mjs"
import { compileClasses } from "./compile.mjs"

export const VERSIONS = ["v3", "v4"]

export const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const { tk } = await import(pathToFileURL(join(pkgDir, "dist/tokens.js")).href)
const { TOKENS, normaliseDefault } = await import(pathToFileURL(join(pkgDir, "scripts/tokens.spec.mjs")).href)

/** The plain palette class that has the colour of a default: `{ path: "neutral.900" }` is `bg-neutral-900`. */
export function referenceClass({ path, opacity }) {
  return `bg-${path.replace(".", "-")}${opacity === undefined ? "" : `/${opacity}`}`
}

/** Every class a test looks at: the fixture page's, every token class, and every default's reference. */
function universe() {
  const references = Object.values(TOKENS).flatMap((pair) => pair.map((value) => referenceClass(normaliseDefault(value))))
  return [...renderedClassLists().flatMap((c) => c.elements.flat()), ...Object.values(tk).flatMap((c) => c.split(" ")), ...references]
}

const compiled = new Map()

/** The compiled classes under `version`: one build, started on first use and shared after. */
export function compiledFor(version) {
  if (!compiled.has(version)) compiled.set(version, compileClasses(version, universe()))
  return compiled.get(version)
}
