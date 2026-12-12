import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { generateClientAugmentation } from "../src/augmentation-generator.js"
import type { FieldAstV2 } from "../src/schema-ast-v2.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

const here = dirname(fileURLToPath(import.meta.url))
const fixtures = join(here, "fixtures", "composite-relations")
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(source: string) {
  const dir = mkdtempSync(join(tmpdir(), "supatype-composite-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, source, "utf8")
  const ast = extractSchemaAstFromTypes(schemaPath, dir)
  if (ast === null) throw new Error("no models extracted")
  return ast
}

function fixtureAst() {
  const ast = extractSchemaAstFromTypes(join(fixtures, "schema.ts"), fixtures)
  if (ast === null) throw new Error("no models extracted from the fixture")
  return ast
}

function field(ast: ReturnType<typeof extract>, model: string, name: string): FieldAstV2 {
  const found = ast.models.find((m) => m.name === model)?.fields[name]
  if (found === undefined) throw new Error(`no field ${model}.${name}`)
  return found
}

const db = (f: FieldAstV2): Record<string, unknown> => ({ ...f.annotations?.db })

const HEAD = `import type { HasMany, ManyToMany, Model, PrimaryKey, RelatedTo, UUID } from "@supatype/types"
export type Membership = Model<{ org: PrimaryKey<UUID>; seat: PrimaryKey<string> }>
export type Badge = Model<{ id: UUID }>
`

describe("relations to a composite-key model: the extractor", () => {
  it("names a link column per key field by default, from the field name", () => {
    const f = field(fixtureAst(), "Assignment", "membership")
    expect(db(f)["foreignKeys"]).toEqual(["membership_org", "membership_seat"])
    expect(db(f)["foreignKey"]).toBe("membership_id")
  })

  it("keeps the columns an override names, in the order given", () => {
    const f = field(fixtureAst(), "Assignment", "reviewer")
    expect(db(f)["foreignKeys"]).toEqual(["org", "reviewer_seat"])
  })

  it("sends a one-field target exactly what it sent before", () => {
    const f = field(fixtureAst(), "Assignment", "badge")
    expect(db(f)).toEqual({ foreignKey: "badge_id" })
  })

  it("lets columns name the one column to a one-field target", () => {
    const ast = extract(`${HEAD}export type A = Model<{ id: UUID; badge: RelatedTo<Badge, { columns: ["badge_ref"] }> }>`)
    expect(db(field(ast, "A", "badge"))).toEqual({ foreignKey: "badge_ref" })
  })

  it("refuses the wrong number of columns (V1)", () => {
    const source = `${HEAD}export type A = Model<{ id: UUID; membership: RelatedTo<Membership, { columns: ["membership_ref"] }> }>`
    expect(() => extract(source)).toThrow(
      "Model 'A': relation 'membership' names 1 column (membership_ref), but Membership's primary key has 2 fields (org, seat). " +
        'Name one column per key field, in that order: columns: ["…", "…"].',
    )
  })

  it("refuses a column named twice (V6)", () => {
    const source = `${HEAD}export type A = Model<{ id: UUID; membership: RelatedTo<Membership, { columns: ["x", "x"] }> }>`
    expect(() => extract(source)).toThrow("Model 'A': relation 'membership' names column 'x' twice. Each key field needs its own column.")
  })

  it("refuses columns on a relation that does not hold the link (V5)", () => {
    const source = `${HEAD}export type Org = Model<{ id: UUID; members: HasMany<Membership, { columns: ["a", "b"] }> }>`
    expect(() => extract(source)).toThrow(
      "Model 'Org': field 'members' sets columns, which only RelatedTo takes. The columns are on the model that holds the link.",
    )
  })
})

describe("relations to a composite-key model: the generated Relationships (risk R1)", () => {
  const out = generateClientAugmentation(fixtureAst())

  /** The `Relationships` block of `table`, headed by its name, as the pinned file spells it. */
  function relationshipsOf(table: string): string {
    const start = out.indexOf(`${table}: {`)
    const from = out.indexOf("      Relationships: [", start)
    const end = out.indexOf("\n      ]", from) + "\n      ]".length
    return `${table}\n${out.slice(from, end)}`
  }

  const pinned = readFileSync(join(fixtures, "relationships.txt"), "utf8").replace(/\r\n/g, "\n").trimEnd().split("\n\n")

  it("writes exactly the pinned text for the model that holds the links", () => {
    expect(relationshipsOf("assignment")).toBe(pinned[0])
  })

  it("writes exactly the pinned text for the junction to a composite side", () => {
    expect(relationshipsOf("badge_membership")).toBe(pinned[1])
  })

  it("types each owned link column from its target key field, and leaves a shared one to its owner", () => {
    const row = out.slice(out.indexOf("assignment: {"), out.indexOf("Insert:", out.indexOf("assignment: {")))
    expect(row).toMatch(/^ +membership_org: string$/m)
    expect(row).toMatch(/^ +membership_seat: string$/m)
    expect(row).toMatch(/^ +reviewer_seat: string \| null$/m)
    expect(row.match(/^ +org: /gm)).toHaveLength(1)
  })
})
