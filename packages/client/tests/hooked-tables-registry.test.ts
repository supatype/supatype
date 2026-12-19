import { afterEach, describe, expect, it } from "vitest"
import { forgetRegisteredHookedTables, registerHookedTables } from "../src/index.js"
import { registeredHookedTable } from "../src/hooked-tables-registry.js"

describe("registerHookedTables", () => {
  afterEach(forgetRegisteredHookedTables)

  it("records the hooks and validators each table declares", () => {
    registerHookedTables({ version: 1, tables: { orders: { events: ["beforeChange", "afterDelete"], validators: false }, users: { events: [], validators: true } } })
    expect(registeredHookedTable("orders")).toEqual({ events: ["beforeChange", "afterDelete"], validators: false })
    expect(registeredHookedTable("users")).toEqual({ events: [], validators: true })
    expect(registeredHookedTable("lines")).toBeUndefined()
  })

  it("drops events it does not know and tables that declare nothing", () => {
    registerHookedTables({ version: 1, tables: { orders: { events: ["beforeChange", "onTuesday"], validators: false }, quiet: { events: [], validators: false } } })
    expect(registeredHookedTable("orders")?.events).toEqual(["beforeChange"])
    expect(registeredHookedTable("quiet")).toBeUndefined()
  })

  it("ignores a document from a newer generator rather than reading it by the wrong rules", () => {
    registerHookedTables({ version: 2, tables: { orders: { events: ["beforeChange"], validators: false } } })
    expect(registeredHookedTable("orders")).toBeUndefined()
  })
})
