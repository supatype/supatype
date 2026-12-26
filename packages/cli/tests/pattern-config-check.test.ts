import { describe, expect, it } from "vitest"
import { patternProblems, type PatternSchema } from "../src/pattern-config-check.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { projectConfig } from "./support/project-config.js"

type Pattern = NonNullable<NonNullable<SupatypeProjectConfig["admin"]>["patterns"]>[number]

/** Page.body allows hero and prose; Post.content allows prose only; Page.title is not a blocks field. */
const schema: PatternSchema = {
  models: [
    {
      name: "Page",
      fields: {
        title: { kind: "text" },
        body: {
          kind: "blocks",
          blocks: [
            { name: "hero", fields: { heading: { kind: "text" }, level: { kind: "int" } } },
            { name: "prose", fields: { body: { kind: "richText" } } },
          ],
        },
      },
    },
    { name: "Post", fields: { content: { kind: "blocks", blocks: [{ name: "prose", fields: { body: { kind: "richText" } } }] } } },
  ],
}

const landing: Pattern = {
  name: "landing",
  label: "Landing",
  blocks: [{ type: "hero", data: { heading: "Hi" } }, { type: "prose", data: {} }],
}

function problems(...patterns: Pattern[]): string[] {
  return patternProblems(projectConfig({ admin: { patterns } }), schema)
}

describe("the patterns a push checks", () => {
  it("lets a sound pattern through, with and without targets", () => {
    expect(problems(landing)).toEqual([])
    expect(problems({ ...landing, fields: ["Page.body"] })).toEqual([])
  })

  it("says nothing when no pattern is declared", () => {
    expect(patternProblems(projectConfig(), schema)).toEqual([])
  })

  it("refuses a block type no blocks field has", () => {
    expect(problems({ ...landing, blocks: [{ type: "gallery", data: {} }] })).toEqual([
      'Pattern "landing": block type "gallery" is not declared by any blocks field.',
    ])
  })

  it("refuses a block type the targeted field does not allow", () => {
    expect(problems({ ...landing, fields: ["Post.content"] })).toEqual([
      'Pattern "landing": block type "hero" is not one of the types of Post.content (prose).',
    ])
  })

  it("refuses a field the block does not declare", () => {
    const [line] = problems({ ...landing, fields: ["Page.body"], blocks: [{ type: "hero", data: { heading: "x", nope: 1 } }] })
    expect(line).toBe('Pattern "landing": block "hero" has no field "nope" (Page.body declares heading, level).')
  })

  it("refuses a target that is not a blocks field, and names the model or field that is missing", () => {
    expect(problems({ ...landing, fields: ["Page.title"] })).toEqual([
      'Pattern "landing": "Page.title" is not a blocks field, so a pattern cannot be inserted there.',
    ])
    expect(problems({ ...landing, fields: ["Nope.body"] })[0]).toContain('"Nope.body" names no model')
    expect(problems({ ...landing, fields: ["Page.nope"] })[0]).toContain('"Page.nope" names no field')
    expect(problems({ ...landing, fields: ["Page"] })[0]).toContain('is not written "Model.field"')
  })

  it("refuses an untargeted pattern no single field can hold", () => {
    const mixed: Pattern = { ...landing, blocks: [{ type: "hero", data: { nope: 1 } }, { type: "prose", data: {} }] }
    const lines = problems(mixed)
    expect(lines[0]).toContain("no blocks field allows all of its blocks")
    expect(lines.join("\n")).toContain('Page.body: block "hero" has no field "nope"')
  })

  it("refuses a pattern with no blocks and a name used twice", () => {
    expect(problems({ ...landing, blocks: [] })).toEqual(['Pattern "landing": it has no blocks, so there is nothing to insert.'])
    expect(problems(landing, landing)).toEqual(['Pattern "landing": another pattern already has this name.'])
  })

  it("reports every problem in one pass, each naming its pattern", () => {
    const lines = problems({ ...landing, name: "a", blocks: [{ type: "gallery", data: {} }] }, { ...landing, name: "b", fields: ["Page.title"] })
    expect(lines.map((l) => l.slice(0, 11))).toEqual(['Pattern "a"', 'Pattern "b"'])
  })
})
