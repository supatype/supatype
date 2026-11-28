import { describe, expect, it, vi } from "vitest"
import { LLMS_FULL_TEXT } from "../src/generated/llms-docs.js"
import { searchDocs, searchSections, splitSections } from "../src/mcp/docs-search.js"

const DOCS = [
  "# Title",
  "",
  "intro words",
  "",
  "## Row level security",
  "Owner rules compile to policies.",
  "```sh",
  "# not a heading",
  "```",
  "",
  "### Storage buckets",
  "Buckets hold files with signed urls.",
  "",
  "## Realtime",
  "Subscribe to changes. Security rules apply to every event.",
].join("\n")

describe("splitSections", () => {
  it("splits at ## and ### headings and keeps a # line inside a fence in its section", () => {
    const sections = splitSections(DOCS)
    expect(sections.map((s) => s.title)).toEqual(["Overview", "Row level security", "Storage buckets", "Realtime"])
    expect(sections[1]?.body).toContain("# not a heading")
  })
})

describe("searchSections", () => {
  const sections = splitSections(DOCS)

  it("ranks the section whose title and body match first", () => {
    const hits = searchSections(sections, "row level security", 5)
    expect(hits[0]?.title).toBe("Row level security")
    expect(hits.map((h) => h.title)).toContain("Realtime")
  })

  it("returns nothing for words no section has, and for an empty query", () => {
    expect(searchSections(sections, "kubernetes", 5)).toEqual([])
    expect(searchSections(sections, "  ", 5)).toEqual([])
  })

  it("never returns more than the limit", () => {
    expect(searchSections(sections, "rules security buckets", 2)).toHaveLength(2)
  })
})

describe("the bundled docs", () => {
  it("answer a query with at most five titled excerpts", () => {
    const hits = searchDocs("row level security owner")
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.length).toBeLessThanOrEqual(5)
    for (const hit of hits) {
      expect(hit.title).not.toBe("")
      expect(hit.excerpt.length).toBeGreaterThan(0)
    }
  })
})

describe("the embedded docs", () => {
  it("answer a query when no docs file and no filesystem is reachable", async () => {
    vi.resetModules()
    const refuse = (): never => {
      throw new Error("filesystem touched")
    }
    vi.doMock("node:fs", () => ({ existsSync: () => false, readFileSync: refuse }))
    vi.doMock("node:fs/promises", () => ({ readFile: refuse }))
    try {
      const fresh = await import("../src/mcp/docs-search.js")
      const hits = fresh.searchDocs("row level security owner")
      expect(hits.length).toBeGreaterThan(0)
    } finally {
      vi.doUnmock("node:fs")
      vi.doUnmock("node:fs/promises")
    }
  })

  it("are the generated constant, which is not empty", () => {
    expect(LLMS_FULL_TEXT.length).toBeGreaterThan(1000)
    expect(splitSections(LLMS_FULL_TEXT).length).toBeGreaterThan(10)
  })
})
