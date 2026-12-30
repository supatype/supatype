/**
 * Typecheck every TypeScript block in the skill's recipes (skills/supatype/references/) against this
 * repo's own packages. An app builder copies these into people's apps, so each must compile. Unlike
 * the docs check, no block is exempt. Build the packages first, as for check-docs-code-blocks.mjs.
 *
 * Usage: node scripts/check-builder-recipes.mjs
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const REFERENCES = join(ROOT, "skills", "supatype", "references")
// Inside the docs check's package, so a block resolves @supatype/* through its node_modules.
const HOME = join(ROOT, "tests", "docs-code-blocks")
const OUT = join(HOME, ".recipes")

function writeBlocks(into) {
  const names = ["cloud-flow.md", ...readdirSync(join(REFERENCES, "recipes")).map((name) => join("recipes", name))]
  let written = 0
  for (const name of names) {
    const text = readFileSync(join(REFERENCES, name), "utf8").replace(/\r\n/g, "\n")
    const stem = name.replace(/\\|\//g, "__").replace(/\.md$/, "")
    for (const [index, [, lang, body]] of [...text.matchAll(/```(ts|tsx)\n([\s\S]*?)```/g)].entries()) {
      writeFileSync(join(into, `${stem}__${index}.${lang}`), body, "utf8")
      written += 1
    }
  }
  return written
}

function typecheck() {
  const compilerOptions = {
    strict: true, exactOptionalPropertyTypes: true, noEmit: true, skipLibCheck: true, moduleDetection: "force",
    allowImportingTsExtensions: true, target: "ES2022", module: "Preserve", moduleResolution: "bundler",
    lib: ["ES2022", "DOM", "DOM.AsyncIterable"], jsx: "react-jsx", types: ["node", "react"],
  }
  writeFileSync(join(OUT, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["./**/*.ts", "./**/*.tsx"] }))
  const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc")
  return spawnSync(process.execPath, [tsc, "-p", join(OUT, "tsconfig.json")], { cwd: ROOT, encoding: "utf8" })
}

rmSync(OUT, { recursive: true, force: true })
const blocks = join(OUT, "blocks")
mkdirSync(blocks, { recursive: true })
cpSync(join(HOME, "fixtures", "recipes"), OUT, { recursive: true })
cpSync(join(HOME, "fixtures", "supatype.ts"), join(blocks, "supatype.ts"))
const written = writeBlocks(blocks)
const result = typecheck()
rmSync(OUT, { recursive: true, force: true })
console.log(`checked ${written} recipe code block(s)`)
if (result.status !== 0 || written === 0) {
  console.error(`${result.stdout}${result.stderr}`)
  process.exit(1)
}
