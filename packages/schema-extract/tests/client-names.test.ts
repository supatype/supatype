import { describe, expect, it } from "vitest"
import { camelName, isDeclaredName, snakeName } from "../src/messaging-declaration.js"

/** How `@supatype/client` turns `client.topics.<property>` back into the name it calls. */
const clientSnake = (property: string): string =>
  property.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/-/g, "_")

/** Every name of up to `length` characters over the kinds of character a name can mix. */
function namesUpTo(length: number): string[] {
  const alphabet = ["a", "b", "1", "2", "-", "_"]
  let layer = ["a", "b"]
  const all = [...layer]
  for (let i = 1; i < length; i++) {
    layer = layer.flatMap((name) => alphabet.map((c) => name + c))
    all.push(...layer)
  }
  return all
}

describe("topic and queue names on the client", () => {
  const names = namesUpTo(6)

  it("accepts a name exactly when the client turns its property back into the name in SQL", () => {
    const wrong = names.filter((name) => isDeclaredName(name) !== (clientSnake(camelName(name)) === snakeName(name)))
    expect(wrong).toEqual([])
  })

  it("gives two accepted names one property only when they are one name in SQL", () => {
    const accepted = names.filter(isDeclaredName)
    const sqlNames = new Set(accepted.map(snakeName))
    const properties = new Set(accepted.map(camelName))
    expect(properties.size).toBe(sqlNames.size)
  })

  it("keeps the underscore of a part that starts with a digit", () => {
    expect(["batch-2", "batch_2", "order-events", "a1", "audit_log_v2"].map(camelName)).toEqual([
      "batch_2", "batch_2", "orderEvents", "a1", "auditLogV2",
    ])
  })
})
