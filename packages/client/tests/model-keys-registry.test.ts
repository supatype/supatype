/**
 * How the client learns the primary key of every table.
 *
 * The generated `supatype/generated/client.ts` calls `registerModelKeys` when it is imported, as it
 * calls `registerFieldKinds` and `registerDraftModels`. Unlike the draft registry, every model is in it.
 */
import { afterEach, describe, expect, it } from "vitest"
import {
  forgetRegisteredModelKeys,
  registerModelKeys,
  registeredModelKey,
} from "../src/model-keys-registry.js"

afterEach(() => forgetRegisteredModelKeys())

describe("registerModelKeys", () => {
  it("makes each table's key available", () => {
    registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" }, pages: { primaryKey: "slug" } } })
    expect(registeredModelKey("points")).toEqual({ primaryKey: "id" })
    expect(registeredModelKey("pages")).toEqual({ primaryKey: "slug" })
  })

  it("reports nothing for a table that was not registered", () => {
    registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" } } })
    expect(registeredModelKey("orders")).toBeUndefined()
  })

  it("reports nothing before anything is registered", () => {
    expect(registeredModelKey("points")).toBeUndefined()
  })

  it("replaces what an earlier call registered, so a switched project does not keep the old tables", () => {
    registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" } } })
    registerModelKeys({ version: 1, tables: { orders: { primaryKey: "id" } } })
    expect(registeredModelKey("points")).toBeUndefined()
    expect(registeredModelKey("orders")).toBeDefined()
  })

  it("ignores a document from a generator newer than this client", () => {
    registerModelKeys({ version: 2, tables: { points: { primaryKey: "id" } } })
    expect(registeredModelKey("points")).toBeUndefined()
  })

  it("ignores a document that is not an object, or whose tables are not", () => {
    registerModelKeys({ version: 1, tables: null })
    registerModelKeys({ version: 1, tables: ["points"] })
    expect(registeredModelKey("points")).toBeUndefined()
    // Plain JavaScript calls this too.
    // @ts-expect-error a document is an object
    registerModelKeys(null)
    expect(registeredModelKey("points")).toBeUndefined()
  })

  it("skips an entry without a usable key and keeps the rest", () => {
    registerModelKeys({
      version: 1,
      tables: { points: { primaryKey: "id" }, empty: { primaryKey: "" }, wrong: { primaryKey: 3 }, bare: "id" },
    })
    expect(registeredModelKey("points")).toEqual({ primaryKey: "id" })
    expect(registeredModelKey("empty")).toBeUndefined()
    expect(registeredModelKey("wrong")).toBeUndefined()
    expect(registeredModelKey("bare")).toBeUndefined()
  })

  it("forgets everything on request", () => {
    registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" } } })
    forgetRegisteredModelKeys()
    expect(registeredModelKey("points")).toBeUndefined()
  })
})
