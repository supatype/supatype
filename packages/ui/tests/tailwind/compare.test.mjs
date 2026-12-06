// The colours @supatype/ui's parts resolve to must be the colours they had before they read tokens:
// the same class lists rendered, compiled with Tailwind v3 and with v4, and resolved in light and in
// dark, must equal the snapshot recorded from the build before the change (baseline.json).
//
// Slow (it compiles every class twice, about 30s), so it is not in `pnpm test`: run `pnpm test:tailwind`.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createV3, createV4 } from "./compile.mjs"
import { compileAll, snapshot } from "./snapshot.mjs"

const baseline = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "baseline.json"), "utf8"))

/** Every place `actual` differs from `expected`: case, element, state|property, both values. */
function differences(expected, actual) {
  const found = []
  for (const name of Object.keys(expected)) {
    expected[name].forEach((want, index) => {
      const got = actual[name]?.[index] ?? {}
      for (const key of new Set([...Object.keys(want), ...Object.keys(got)])) {
        if (JSON.stringify(want[key]) !== JSON.stringify(got[key])) {
          found.push(`${name} element ${index} ${key}: was ${JSON.stringify(want[key])}, now ${JSON.stringify(got[key])}`)
        }
      }
    })
  }
  return found
}

for (const [version, create] of [["v3", createV3], ["v4", createV4]]) {
  test(`Tailwind ${version}: every part resolves to the colours it had before, in light and in dark`, async () => {
    const compiled = await compileAll(await create())
    assert.deepEqual(differences(baseline[version], snapshot(compiled)), [])
  })
}
