import { describe, expect, it } from "vitest"
import { generateClientAugmentation } from "../src/augmentation-generator.js"

function blockOf(output: string): string {
  const start = output.indexOf("  interface SupatypeQueues {")
  if (start === -1) return ""
  return output.slice(start, output.indexOf("\n  }\n", start) + 5)
}

describe("SupatypeQueues in the client augmentation", () => {
  it("types a queue's message, keyed by its camelCase name", () => {
    const ast = {
      models: [],
      queues: [
        {
          name: "send-welcome",
          message: [
            { name: "userId", type: { kind: "uuid" }, optional: false },
            { name: "locale", type: { kind: "literals", values: ["en", "de"] }, optional: false },
            { name: "tags", type: { kind: "array", items: { kind: "string" } }, optional: true },
          ],
          access: {},
        },
      ],
    }
    expect(blockOf(generateClientAugmentation(ast))).toBe(
      [
        "  interface SupatypeQueues {",
        "    sendWelcome: {",
        "      name: \"send_welcome\"",
        "      message: { userId: string; locale: \"en\" | \"de\"; tags?: string[] }",
        "    }",
        "  }",
        "",
      ].join("\n"),
    )
  })

  it("keys a name with a digit part as the client calls it", () => {
    const ast = { models: [], queues: [{ name: "batch-2", message: [], access: {} }] }
    expect(blockOf(generateClientAugmentation(ast))).toContain("    batch_2: {\n      name: \"batch_2\"")
  })

  it("emits nothing for a schema with no queue, or a malformed one", () => {
    expect(generateClientAugmentation({ models: [] })).not.toContain("SupatypeQueues")
    expect(generateClientAugmentation({ models: [], queues: [{ name: "q" }] })).not.toContain("SupatypeQueues")
  })
})
