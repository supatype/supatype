import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { FieldAstV2 } from "../src/schema-ast-v2.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const HEADER = `import type { Model, LocalizedModel, UUID, Block, Blocks, RichText, Localized, NotLocalized, Optional } from "@supatype/types"\n`

/** Extract a schema made of `body` and return the fields of its first model. */
function fieldsOf(body: string): Record<string, FieldAstV2> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-rt-blocks-"))
  dirs.push(dir)
  const path = join(dir, "schema.ts")
  writeFileSync(path, HEADER + body, "utf8")
  const model = extractSchemaAstFromTypes(path, dir)?.models[0]
  if (model === undefined) throw new Error("no model extracted")
  return model.fields
}

function field(fields: Record<string, FieldAstV2>, name: string): FieldAstV2 {
  const found = fields[name]
  if (found === undefined) throw new Error(`no field ${name}`)
  return found
}

const names = (f: FieldAstV2 | undefined): string[] => (f?.blocks ?? []).map((b) => b.name)

const localizedOf = (f: FieldAstV2 | undefined, name: string): unknown => f?.blocks?.[0]?.fields[name]?.localized

const BLOCKS = `
type Hero = Block<"hero", { heading: string }, { label: "Hero"; icon: "star" }>
type Quote = Block<"quote", { text: string; by: Optional<string> }>
`

describe("RichText with blocks", () => {
  it("emits the allowed blocks on the rich text field, in the shape a blocks field emits", () => {
    const f = fieldsOf(`${BLOCKS}
export type Page = Model<{ id: UUID; body: RichText<Hero | Quote> }>`)
    const body = field(f, "body")
    expect(body.kind).toBe("richText")
    expect(names(body)).toEqual(["hero", "quote"])
    expect(body.blocks?.[0]).toMatchObject({ name: "hero", label: "Hero", icon: "star" })
    expect(body.blocks?.[0]?.fields["heading"]).toMatchObject({ kind: "text", pgType: "TEXT", required: true })
    expect(body.blocks?.[1]?.fields["by"]).toMatchObject({ kind: "text", required: false })
    expect(body.default).toBeUndefined()
  })

  it("takes one block, and a union written as an alias", () => {
    const f = fieldsOf(`${BLOCKS}
type Any = Hero | Quote
export type Page = Model<{ id: UUID; one: RichText<Hero>; many: RichText<Any> }>`)
    expect(names(field(f, "one"))).toEqual(["hero"])
    expect(names(field(f, "many"))).toEqual(["hero", "quote"])
  })

  it("takes Block<> written in place", () => {
    const f = fieldsOf(`
export type Page = Model<{ id: UUID; body: RichText<Block<"note", { text: string }>> }>`)
    expect(names(field(f, "body"))).toEqual(["note"])
  })

  it("still reads a string literal as the default and declares no blocks", () => {
    const f = fieldsOf(`export type Page = Model<{ id: UUID; intro: RichText<"Welcome."> }>`)
    const intro = field(f, "intro")
    expect(intro.default).toMatchObject({ kind: "value", value: "Welcome." })
    expect(intro.blocks).toBeUndefined()
  })

  it("refuses a member that is not a Block, naming it", () => {
    expect(() =>
      fieldsOf(`${BLOCKS}
export type Page = Model<{ id: UUID; body: RichText<Hero | Nope> }>`),
    ).toThrow(/RichText<\.\.\.> takes Block<\.\.\.> types.*"Nope" is not a Block/)
  })

  it("words the refusal for the field type that held the name", () => {
    const refusal = (field: string): unknown =>
      (() => { try { fieldsOf(`${BLOCKS}\nexport type Page = Model<{ id: UUID; body: ${field} }>`) } catch (error) { return error instanceof Error ? error.message : error } return null })()
    expect(refusal("Blocks<Hero | Nope>")).toMatch(/^Blocks<\.\.\.> takes Block<\.\.\.> types.*"Nope" is not a Block/)
    expect(refusal("RichText<Hero | Nope>")).toMatch(/^RichText<\.\.\.> takes Block<\.\.\.> types.*"Nope" is not a Block/)
  })

  it("refuses an alias that is not a block, and a non-type argument", () => {
    expect(() =>
      fieldsOf(`type Plain = { a: string }
export type Page = Model<{ id: UUID; body: RichText<Plain> }>`),
    ).toThrow(/"Plain" is not a Block/)
    expect(() => fieldsOf(`export type Page = Model<{ id: UUID; body: RichText<string[]> }>`)).toThrow(/not a Block/)
  })
})

describe("nested blocks", () => {
  it("keeps a Blocks field inside a block, with its own union", () => {
    const f = fieldsOf(`
type Cell = Block<"cell", { text: string }>
type Columns = Block<"columns", { cells: Blocks<Cell> }>
export type Page = Model<{ id: UUID; sections: Blocks<Columns> }>`)
    const cells = field(f, "sections").blocks?.[0]?.fields["cells"]
    expect(cells?.kind).toBe("blocks")
    expect(names(cells)).toEqual(["cell"])
    expect(cells?.blocks?.[0]?.fields["text"]).toMatchObject({ kind: "text", pgType: "TEXT" })
  })

  it("keeps rich text with blocks inside a block", () => {
    const f = fieldsOf(`${BLOCKS}
type Prose = Block<"prose", { body: RichText<Hero> }>
export type Page = Model<{ id: UUID; sections: Blocks<Prose> }>`)
    expect(names(field(f, "sections").blocks?.[0]?.fields["body"])).toEqual(["hero"])
  })

  it("resolves an alias used inside another block, whichever is declared first", () => {
    const f = fieldsOf(`
type Row = Block<"row", { cells: Blocks<Cell> }>
type Cell = Block<"cell", { text: string }>
export type Page = Model<{ id: UUID; sections: Blocks<Row> }>`)
    expect(names(field(f, "sections").blocks?.[0]?.fields["cells"])).toEqual(["cell"])
  })

  it("resolves three levels", () => {
    const f = fieldsOf(`
type Leaf = Block<"leaf", { text: string }>
type Mid = Block<"mid", { leaves: Blocks<Leaf> }>
type Top = Block<"top", { mids: Blocks<Mid> }>
export type Page = Model<{ id: UUID; body: RichText<Top> }>`)
    const mids = field(f, "body").blocks?.[0]?.fields["mids"]
    expect(names(mids?.blocks?.[0]?.fields["leaves"])).toEqual(["leaf"])
  })

  it("refuses a block that contains itself, naming the path", () => {
    expect(() =>
      fieldsOf(`
type A = Block<"a", { items: Blocks<B> }>
type B = Block<"b", { items: Blocks<A> }>
export type Page = Model<{ id: UUID; body: Blocks<A> }>`),
    ).toThrow(/Block "A" contains itself: A -> B -> A/)
    expect(() =>
      fieldsOf(`
type A = Block<"a", { items: Blocks<A> }>
export type Page = Model<{ id: UUID; body: RichText<A> }>`),
    ).toThrow(/Block "A" contains itself: A -> A/)
  })
})

describe("auto-localised blocks (D4)", () => {
  it("localises the copy of a block nested inside a block", () => {
    const f = fieldsOf(`
type Cell = Block<"cell", { text: string; count: number }>
type Columns = Block<"columns", { title: string; cells: Blocks<Cell> }>
export type Page = LocalizedModel<{ id: UUID; sections: Blocks<Columns> }>`)
    const columns = field(f, "sections").blocks?.[0]
    expect(columns?.fields["title"]?.localized).toBe(true)
    const cell = columns?.fields["cells"]
    expect(cell?.localized).toBeFalsy()
    expect(localizedOf(cell, "text")).toBe(true)
    expect(cell?.blocks?.[0]?.fields["text"]).toMatchObject({ localized: true, pgType: "JSONB" })
    expect(localizedOf(cell, "count")).toBe(false)
  })

  it("localises a rich text field with blocks as one document per language, and nothing inside it", () => {
    const f = fieldsOf(`${BLOCKS}
export type Page = LocalizedModel<{ id: UUID; body: RichText<Hero | Quote> }>`)
    const body = field(f, "body")
    expect(body.localized).toBe(true)
    expect(localizedOf(body, "heading")).toBe(false)
  })

  it("localises the block fields of a rich text that stays one document for every language", () => {
    const f = fieldsOf(`${BLOCKS}
export type Page = LocalizedModel<{ id: UUID; body: NotLocalized<RichText<Hero>> }>`)
    const body = field(f, "body")
    expect(body.localized).toBeFalsy()
    expect(localizedOf(body, "heading")).toBe(true)
  })

  it("does not localise inside a Blocks field that is localised itself", () => {
    const f = fieldsOf(`
type Cell = Block<"cell", { text: string }>
type Columns = Block<"columns", { title: string; cells: Blocks<Cell> }>
export type Page = LocalizedModel<{ id: UUID; sections: Localized<Blocks<Columns>> }>`)
    const sections = field(f, "sections")
    expect(sections.localized).toBe(true)
    const columns = sections.blocks?.[0]
    expect(columns?.fields["title"]?.localized).toBe(false)
    expect(localizedOf(columns?.fields["cells"], "text")).toBe(false)
  })

  it("does not localise the blocks inside a rich text that a block localises", () => {
    const f = fieldsOf(`${BLOCKS}
type Prose = Block<"prose", { body: RichText<Hero> }>
export type Page = LocalizedModel<{ id: UUID; sections: Blocks<Prose> }>`)
    const body = field(f, "sections").blocks?.[0]?.fields["body"]
    expect(body?.localized).toBe(true)
    expect(localizedOf(body, "heading")).toBe(false)
  })

  it("leaves blocks alone in a model that does not auto-localise", () => {
    const f = fieldsOf(`
type Cell = Block<"cell", { text: string }>
type Columns = Block<"columns", { cells: Blocks<Cell> }>
export type Page = Model<{ id: UUID; sections: Blocks<Columns> }>`)
    expect(localizedOf(field(f, "sections").blocks?.[0]?.fields["cells"], "text")).toBe(false)
  })
})

describe("NotLocalized inside a block", () => {
  it("keeps a copy field of a block alias out of auto-localisation, at every depth", () => {
    const f = fieldsOf(`
type Cell = Block<"cell", { text: string; code: NotLocalized<string> }>
type Columns = Block<"columns", { title: NotLocalized<string>; name: string; cells: Blocks<Cell> }>
export type Page = LocalizedModel<{ id: UUID; sections: Blocks<Columns> }>`)
    const columns = field(f, "sections").blocks?.[0]
    expect(columns?.fields["title"]?.localized).toBeFalsy()
    expect(columns?.fields["name"]?.localized).toBe(true)
    const cell = columns?.fields["cells"]
    expect(localizedOf(cell, "code")).toBeFalsy()
    expect(cell?.blocks?.[0]?.fields["text"]?.localized).toBe(true)
  })

  it("does the same for a Block written in place", () => {
    const f = fieldsOf(`
export type Page = LocalizedModel<{ id: UUID; sections: Blocks<Block<"hero", { title: NotLocalized<string>; name: string }>> }>`)
    const hero = field(f, "sections").blocks?.[0]
    expect(hero?.fields["title"]?.localized).toBeFalsy()
    expect(hero?.fields["name"]?.localized).toBe(true)
  })

  it("does not localise a Block written in place inside a localised document", () => {
    const f = fieldsOf(`
export type Page = LocalizedModel<{ id: UUID; body: RichText<Block<"hero", { name: string }>> }>`)
    expect(field(f, "body").localized).toBe(true)
    expect(localizedOf(field(f, "body"), "name")).toBeFalsy()
  })
})
