import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { FEATURE_PACKAGES, installHint } from "../../src/auto/inputs/editors/peers.js"

/** The packages the inputs ask an app to install come from one list, and that list is the package's own optional peers. */

interface Manifest {
  peerDependencies: Record<string, string>
  peerDependenciesMeta: Record<string, { optional?: boolean }>
}

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8")) as Manifest
const optionalPeers = Object.keys(manifest.peerDependencies).filter((name) => manifest.peerDependenciesMeta[name]?.optional === true)

describe("the packages a missing editor tells an app to install", () => {
  it("are exactly the package's optional peers, each named under one feature", () => {
    const named = Object.values(FEATURE_PACKAGES).flat()
    expect([...named].sort()).toEqual([...optionalPeers].sort())
  })

  it("are named whole in the hint: one line per feature, every package of it", () => {
    for (const feature of Object.keys(FEATURE_PACKAGES) as Array<keyof typeof FEATURE_PACKAGES>) {
      const hint = installHint(feature)
      expect(hint).toBe(`npm install ${FEATURE_PACKAGES[feature].join(" ")}`)
    }
  })
})
