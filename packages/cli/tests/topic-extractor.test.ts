import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { errorMessage } from "../src/error-message.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

/**
 * `Topic<>` declarations: what they extract to (the `TopicAst` the schema engine reads) and every
 * way one is refused at extract time. The engine validates again, but it turns a name, a literal and
 * a rule into SQL, so a mistake is caught here first with the declaration's own name in the message.
 */

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const HEADER = [
  `import type { Model, UUID, Timestamp, Topic, LoggedIn, Public, Private, Role, Any, All, Not, Owner,`,
  `  Rows, In, Eq, AuthUid } from "@supatype/types"`,
  `export type Order = Model<{ id: UUID }, { access: { read: LoggedIn } }>`,
].join("\n")

function extract(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "supatype-topic-"))
  dirs.push(dir)
  const path = join(dir, "schema.ts")
  writeFileSync(path, `${HEADER}\n${body}\n`, "utf8")
  return extractSchemaAstFromTypes(path, dir)
}

function refusal(body: string): string {
  try {
    extract(body)
  } catch (err: unknown) {
    return errorMessage(err)
  }
  throw new Error("the schema was accepted")
}

const ORDERS = `export type OrderEvents = Topic<"order-events", {
  event: {
    orderId: UUID
    status: "placed" | "paid" | "shipped" | "cancelled"
    total: number
    note?: string
  }
  key: "orderId"
  bands: 4
  retention: "30 days"
  durability: "durable"
  access: {
    publish: Any<[Private, Role<"api">]>
    subscribe: Role<"worker">
  }
  groups: {
    fulfilment: Role<"worker">
  }
}>`

describe("extracting a Topic", () => {
  it("emits the engine's TopicAst for the declaration in the contract", () => {
    const topics = extract(ORDERS)?.topics
    expect(topics).toEqual([
      {
        name: "order-events",
        event: [
          { name: "orderId", type: { kind: "uuid" }, optional: false },
          {
            name: "status",
            type: { kind: "literals", values: ["placed", "paid", "shipped", "cancelled"] },
            optional: false,
          },
          { name: "total", type: { kind: "number" }, optional: false },
          { name: "note", type: { kind: "string" }, optional: true },
        ],
        key: "orderId",
        bands: 4,
        retention: "30 days",
        durability: "durable",
        access: {
          publish: { type: "any", rules: [{ type: "private" }, { type: "role", roles: ["api"] }] },
          subscribe: { type: "role", roles: ["worker"] },
        },
        groups: { fulfilment: { type: "role", roles: ["worker"] } },
      },
    ])
  })

  it("leaves out what the declaration leaves out, for the engine to default", () => {
    const topic = extract(`export type T = Topic<"audit", { event: { actor: string } }>`)?.topics?.[0]
    expect(topic).toEqual({
      name: "audit",
      event: [{ name: "actor", type: { kind: "string" }, optional: false }],
      access: {},
      groups: {},
    })
  })

  it("reads every event type of slice 1", () => {
    const topic = extract(`export type T = Topic<"t", { event: {
      at: Timestamp
      flag: boolean
      tags: string[]
      lines: Array<{ sku: string; qty: number }>
      ship: { to: { city: string }; express?: boolean }
    } }>`)?.topics?.[0]
    expect(topic?.event).toEqual([
      { name: "at", type: { kind: "timestamp" }, optional: false },
      { name: "flag", type: { kind: "boolean" }, optional: false },
      { name: "tags", type: { kind: "array", items: { kind: "string" } }, optional: false },
      {
        name: "lines",
        type: {
          kind: "array",
          items: {
            kind: "object",
            fields: [
              { name: "sku", type: { kind: "string" }, optional: false },
              { name: "qty", type: { kind: "number" }, optional: false },
            ],
          },
        },
        optional: false,
      },
      {
        name: "ship",
        type: {
          kind: "object",
          fields: [
            {
              name: "to",
              type: { kind: "object", fields: [{ name: "city", type: { kind: "string" }, optional: false }] },
              optional: false,
            },
            { name: "express", type: { kind: "boolean" }, optional: true },
          ],
        },
        optional: false,
      },
    ])
  })

  it("reads an event given as a type alias in the same file", () => {
    const topic = extract(`type Tick = { n: number }
export type T = Topic<"tick", { event: Tick }>`)?.topics?.[0]
    expect(topic?.event).toEqual([{ name: "n", type: { kind: "number" }, optional: false }])
  })

  it("takes Public, LoggedIn and Not as topic rules", () => {
    const topic = extract(`export type T = Topic<"t", { event: { a: string }, access: {
      publish: Public
      subscribe: All<[LoggedIn, Not<Role<"banned">>]>
    } }>`)?.topics?.[0]
    expect(topic?.access).toEqual({
      publish: { type: "public" },
      subscribe: { type: "all", rules: [{ type: "authenticated" }, { type: "not", rule: { type: "role", roles: ["banned"] } }] },
    })
  })

  it("emits no topics key for a schema with none", () => {
    expect(extract(`export type Other = Model<{ id: UUID }, { access: { read: Public } }>`)?.topics).toBeUndefined()
  })
})

describe("refusing a Topic", () => {
  it("refuses a row-bound rule on an operation, naming the topic and the rule", () => {
    const message = refusal(`export type T = Topic<"t", { event: { a: string }, access: { publish: Owner<"a"> } }>`)
    expect(message).toContain('Topic "t"')
    expect(message).toContain("publish")
    expect(message).toContain("row")
  })

  it("refuses a row-bound rule nested in a composition", () => {
    expect(
      refusal(`export type T = Topic<"t", { event: { a: string }, access: { subscribe: Any<[Role<"x">, In<"a", Rows<"o", "id", Eq<"id", AuthUid>>>]> } }>`),
    ).toContain("row")
  })

  it("refuses a row-bound rule on a group", () => {
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, groups: { g: Owner<"a"> } }>`)).toContain("group")
  })

  it("refuses an access operation a topic does not have", () => {
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, access: { delete: Public } }>`)).toContain("publish or subscribe")
  })

  it("refuses an event field type outside slice 1", () => {
    const message = refusal(`export type T = Topic<"t", { event: { when: Date } }>`)
    expect(message).toContain("when")
    expect(message).toContain("string, number, boolean")
  })

  it("refuses a union that is not all string literals", () => {
    expect(refusal(`export type T = Topic<"t", { event: { s: "a" | 1 } }>`)).toContain("s")
  })

  it("refuses a key that is not a field of the event", () => {
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, key: "b" }>`)).toContain("key")
  })

  it("refuses a key that is not a string or UUID field", () => {
    expect(refusal(`export type T = Topic<"t", { event: { n: number }, key: "n" }>`)).toContain("string or UUID")
  })

  it("refuses bands outside 1 to 1024, or not a literal number", () => {
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, bands: 0 }>`)).toContain("bands")
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, bands: 2000 }>`)).toContain("bands")
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, bands: number }>`)).toContain("bands")
  })

  it("refuses a durability that is not relaxed, durable or replicated", () => {
    expect(refusal(`export type T = Topic<"t", { event: { a: string }, durability: "forever" }>`)).toContain("durability")
  })

  it("refuses a name that cannot be a table name", () => {
    expect(refusal(`export type T = Topic<"Order Events", { event: { a: string } }>`)).toContain("name")
    expect(refusal(`export type T = Topic<"", { event: { a: string } }>`)).toContain("name")
  })

  it("refuses two topics that become one table", () => {
    const message = refusal(`export type A = Topic<"order-events", { event: { a: string } }>
export type B = Topic<"order_events", { event: { a: string } }>`)
    expect(message).toContain("order_events")
  })

  it("refuses a topic with no event", () => {
    expect(refusal(`export type T = Topic<"t", { access: { publish: Public } }>`)).toContain("event")
  })
})
