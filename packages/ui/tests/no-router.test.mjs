// The basic parts are shared by apps that have no router and by packages that are not Studio, so
// nothing under src/ may import react-router, react-router-dom or @supatype/studio.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const srcDir = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "src")
const FORBIDDEN = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'](react-router(?:-dom)?|@supatype\/studio)(?:\/[^"']*)?["']/g

/** Every .ts and .tsx file under `dir`, as an absolute path. */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

test("no file under src imports react-router, react-router-dom or @supatype/studio", () => {
  const offences = sourceFiles(srcDir).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(FORBIDDEN)].map((m) => `${file.slice(srcDir.length + 1)} imports ${m[1]}`),
  )
  assert.deepEqual(offences, [])
})
