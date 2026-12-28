import { describe, expect, it } from "vitest"
import { generateClientAugmentation } from "../src/augmentation-generator.js"

function blockOf(output: string): string {
  const start = output.indexOf("  interface SupatypeTopics {")
  if (start === -1) return ""
  return output.slice(start, output.indexOf("\n  }\n", start) + 5)
}

describe("SupatypeTopics in the client augmentation", () => {
  it("types a keyed topic's event and groups", () => {
    const ast = {
      models: [],
      topics: [
        {
          name: "order-events",
          key: "orderId",
          event: [
            { name: "orderId", type: { kind: "uuid" }, optional: false },
            { name: "status", type: { kind: "literals", values: ["placed", "paid"] }, optional: false },
            { name: "note", type: { kind: "string" }, optional: true },
            { name: "placedAt", type: { kind: "timestamp" }, optional: false },
            {
              name: "address",
              type: { kind: "object", fields: [{ name: "city", type: { kind: "string" }, optional: false }] },
              optional: false,
            },
            { name: "tags", type: { kind: "array", items: { kind: "string" } }, optional: false },
          ],
          access: {},
          groups: { fulfilment: {}, email: {} },
        },
      ],
    }
    expect(blockOf(generateClientAugmentation(ast))).toBe(
      [
        "  interface SupatypeTopics {",
        "    orderEvents: {",
        "      name: \"order_events\"",
        "      event: { orderId: string; status: \"placed\" | \"paid\"; note?: string; placedAt: string; address: { city: string }; tags: string[] }",
        "      groups: \"fulfilment\" | \"email\"",
        "    }",
        "  }",
        "",
      ].join("\n"),
    )
  })

  it("gives a topic with no groups the never type", () => {
    const ast = {
      models: [],
      topics: [
        { name: "audit_log", event: [{ name: "actor", type: { kind: "string" }, optional: false }], access: {}, groups: {} },
      ],
    }
    const block = blockOf(generateClientAugmentation(ast))
    expect(block).toContain("auditLog: {")
    expect(block).toContain("groups: never")
  })

  it("emits nothing when no topic is declared", () => {
    expect(generateClientAugmentation({ models: [] })).not.toContain("SupatypeTopics")
  })
})

describe("a topic whose name has a digit part", () => {
  it("is keyed as the client calls it", () => {
    const ast = { models: [], topics: [{ name: "batch-2", event: [], access: {}, groups: {} }] }
    expect(generateClientAugmentation(ast)).toContain("    batch_2: {")
  })
})
