import { describe, expect, it } from "vitest"
import {
  isEverythingOff,
  isMcpConfig,
  isModelOff,
  isOperationOff,
  withEverythingOff,
  withModelOff,
  withOperationOff,
  type McpModelDeclaration,
} from "../src/lib/app-mcp-config.js"

/**
 * The narrow-only runtime switch (`/admin/v1/config/mcp`). Every function here builds the value
 * PATCH sends, so each one is held to the wire shapes of the contract: `{ "<model>": [ops] }`,
 * `{ "<model>": "all" }` and `{ "*": "all" }`.
 */

const TASK: McpModelDeclaration = { model: "Task", operations: ["read", "create", "update", "delete"] }

describe("what is off", () => {
  it("reads an operation off by itself, by its model or by the whole app", () => {
    expect(isOperationOff({ Task: ["delete"] }, "Task", "delete")).toBe(true)
    expect(isOperationOff({ Task: ["delete"] }, "Task", "read")).toBe(false)
    expect(isOperationOff({ Task: "all" }, "Task", "read")).toBe(true)
    expect(isOperationOff({ "*": "all" }, "Task", "read")).toBe(true)
    expect(isOperationOff({ Note: "all" }, "Task", "read")).toBe(false)
  })

  it("calls a model off only when every operation it declares is", () => {
    expect(isModelOff({ Task: ["delete"] }, TASK)).toBe(false)
    expect(isModelOff({ Task: ["read", "create", "update", "delete"] }, TASK)).toBe(true)
    expect(isModelOff({ Task: "all" }, TASK)).toBe(true)
  })

  it("knows the whole app is off only by the star entry", () => {
    expect(isEverythingOff({ "*": "all" })).toBe(true)
    expect(isEverythingOff({ Task: "all" })).toBe(false)
  })
})

describe("what the page sends", () => {
  it("drops one operation and keeps the model's others as they were", () => {
    const first = withOperationOff({}, TASK, { op: "delete", off: true })
    expect(first).toEqual({ Task: ["delete"] })
    expect(withOperationOff(first, TASK, { op: "update", off: true })).toEqual({ Task: ["update", "delete"] })
  })

  it("puts an operation back, and drops the entry when nothing is left off", () => {
    expect(withOperationOff({ Task: ["delete"] }, TASK, { op: "delete", off: false })).toEqual({})
    expect(withOperationOff({ Task: ["update", "delete"] }, TASK, { op: "update", off: false })).toEqual({ Task: ["delete"] })
  })

  it("expands a whole-model entry into the operations still on when one comes back", () => {
    expect(withOperationOff({ Task: "all" }, TASK, { op: "read", off: false })).toEqual({ Task: ["create", "update", "delete"] })
  })

  it("leaves other models alone", () => {
    expect(withOperationOff({ Note: ["delete"] }, TASK, { op: "delete", off: true })).toEqual({ Note: ["delete"], Task: ["delete"] })
  })

  it("switches a model off whole, and back on by dropping its entry", () => {
    expect(withModelOff({ Task: ["delete"] }, "Task", true)).toEqual({ Task: "all" })
    expect(withModelOff({ Task: "all", Note: ["delete"] }, "Task", false)).toEqual({ Note: ["delete"] })
  })

  it("switches everything off as one star entry, and on as nothing", () => {
    expect(withEverythingOff(true)).toEqual({ "*": "all" })
    expect(withEverythingOff(false)).toEqual({})
  })
})

describe("the config the server answers", () => {
  const task = { model: "Task", table: "task", operations: ["read"], fields: [], versions: false }
  const ok = { enabled: true, consent_url: null, models: [task], disabled_operations: { Task: ["read"], "*": "all" } }

  it("accepts the contract's shape, with a consent url or none", () => {
    expect(isMcpConfig(ok)).toBe(true)
    expect(isMcpConfig({ ...ok, consent_url: "https://app.acme.com/oauth/consent" })).toBe(true)
  })

  it("refuses a model that is only a name and its operations", () => {
    expect(isMcpConfig({ ...ok, models: [{ model: "Task", operations: ["read"] }] })).toBe(false)
  })

  it("refuses a disabled value that is neither a list nor all", () => {
    expect(isMcpConfig({ ...ok, disabled_operations: { Task: "some" } })).toBe(false)
    expect(isMcpConfig({ ...ok, disabled_operations: { Task: [1] } })).toBe(false)
  })

  it("refuses an answer with no models list", () => {
    expect(isMcpConfig({ enabled: true, disabled_operations: {} })).toBe(false)
  })
})
