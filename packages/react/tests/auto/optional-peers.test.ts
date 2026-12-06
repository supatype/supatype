import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { FEATURE_PACKAGES, installHint, type Feature } from "../../src/auto/inputs/editors/peers.js"

/** The packages the inputs ask an app to install come from one list, and that list is the package's own optional peers. */

const isFeature = (name: string): name is Feature => name in FEATURE_PACKAGES

/** The names under `peerDependencies` that `peerDependenciesMeta` marks optional. */
function optionalPeersOf(manifest: unknown): string[] {
  if (typeof manifest !== "object" || manifest === null) return []
  const peers = "peerDependencies" in manifest && typeof manifest.peerDependencies === "object" && manifest.peerDependencies !== null ? Object.keys(manifest.peerDependencies) : []
  const meta = "peerDependenciesMeta" in manifest && typeof manifest.peerDependenciesMeta === "object" && manifest.peerDependenciesMeta !== null ? manifest.peerDependenciesMeta : {}
  return peers.filter((name) => {
    const entry: unknown = Object.entries(meta).find(([key]) => key === name)?.[1]
    return typeof entry === "object" && entry !== null && "optional" in entry && entry.optional === true
  })
}

const manifest: unknown = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"))
const optionalPeers = optionalPeersOf(manifest)

describe("the packages a missing editor tells an app to install", () => {
  it("are exactly the package's optional peers, each named under one feature", () => {
    const named = Object.values(FEATURE_PACKAGES).flat()
    expect(optionalPeers.length).toBeGreaterThan(0)
    expect([...named].sort()).toEqual([...optionalPeers].sort())
  })

  it("are named whole in the hint: one line per feature, every package of it", () => {
    for (const feature of Object.keys(FEATURE_PACKAGES).filter(isFeature)) {
      const hint = installHint(feature)
      expect(hint).toBe(`npm install ${FEATURE_PACKAGES[feature].join(" ")}`)
    }
  })
})
