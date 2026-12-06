// Records the colour snapshot of the current build as tests/tailwind/baseline.json. Run it only
// from a commit whose classes are the look to keep (the one before the colours moved to tokens).
import { writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createV3, createV4 } from "./compile.mjs"
import { compileAll, snapshot } from "./snapshot.mjs"

const out = {}
for (const [version, create] of [["v3", createV3], ["v4", createV4]]) out[version] = snapshot(await compileAll(await create()))
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "baseline.json"), JSON.stringify(out, null, 1) + "\n")
console.log("recorded", Object.keys(out.v3).length, "cases")
