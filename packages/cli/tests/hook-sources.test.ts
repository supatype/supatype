import { describe, expect, it } from "vitest"
import { changedHookNames, hasDotSegment, hookNameProblem } from "../src/hook-sources.js"

/** The hook-source rules `pull --deployed` and the push guard share. */

describe("hookNameProblem", () => {
  it("accepts the names Cloud stores, capitals and a leading underscore included", () => {
    for (const name of ["moderate-post", "ModeratePost", "_supatype-hooks", "a", "x".repeat(63)]) expect(hookNameProblem(name)).toBeUndefined()
  })

  it("refuses what Cloud would not store", () => {
    for (const name of ["", "-x", "a b", "a.b", "../x", "x".repeat(64)]) expect(hookNameProblem(name)).toContain("not a valid hook name")
  })
})

describe("hasDotSegment", () => {
  it("is true for a hidden file or folder anywhere in the path", () => {
    expect(["a/.b", ".a", "a/.b/c.ts", "./a.ts", "a\\.b"].map(hasDotSegment)).toEqual([true, true, true, true, true])
    expect(["a/b.ts", "a.b/c.ts"].map(hasDotSegment)).toEqual([false, false])
  })
})

describe("changedHookNames", () => {
  const deployed = [
    { name: "same", source: "s" },
    { name: "edited", source: "theirs" },
    { name: "gone", source: "g" },
    { name: "multi", source: "i", files: { "index.ts": "i", "util.ts": "u" } },
    { name: "_supatype-hooks", source: "adapter" },
  ]

  it("names deployed handlers whose files differ or that have no local copy, and skips the adapter", () => {
    const local = [
      { name: "same", source: "s" },
      { name: "edited", source: "mine" },
      { name: "multi", source: "i", files: { "index.ts": "i", "util.ts": "changed" } },
      { name: "brand-new", source: "n" },
    ]
    expect(changedHookNames(deployed, local, "_supatype-hooks")).toEqual(["edited", "gone", "multi"])
  })

  it("names nothing when every deployed handler is here as deployed", () => {
    const local = deployed.map((bundle) => ({ ...bundle }))
    expect(changedHookNames(deployed, local, "_supatype-hooks")).toEqual([])
  })
})
