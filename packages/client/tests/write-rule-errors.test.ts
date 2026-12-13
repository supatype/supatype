import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, isWriteRuleRefusal, NestedWriteError, WriteRuleError, type AnyDatabase } from "../src/index.js"
import { jsonResponse, mockFetch } from "./support/fetch-mock.js"

// The database refuses a write that breaks a write rule with SQLSTATE 42501 and a DETAIL naming which rule:
// immutable_column, inherit_mismatch, record_not_visible and parent_not_visible. Every route that carries
// the refusal gives it as a WriteRuleError (or, for a nested row, a NestedWriteError that names the row), so
// a caller tests for it with isWriteRuleRefusal, and an ordinary permission error is left alone.

const BASE = "http://localhost:18473"
const client = () => createClient<AnyDatabase>({ url: BASE, anonKey: "anon-key" })

const serve = (body: unknown, status = 403): void => {
  vi.stubGlobal("fetch", mockFetch(() => Promise.resolve(jsonResponse(body, status))))
}

/** What PostgREST answers for a database error: SQLSTATE as `code`, the DETAIL line as `details`. */
const postgrest = (message: string, detail: Record<string, unknown>) => ({ code: "42501", message, details: JSON.stringify(detail), hint: null })

afterEach(() => vi.unstubAllGlobals())

describe("a write rule's refusal through REST", () => {
  it.each([
    ["immutable_column", 'column "name" of "public.interface" cannot be changed after the row is created', { table: "interface", column: "name" }],
    ["inherit_mismatch", 'column "tenant" of "public.task" must match the row "project" points at', { table: "task", column: "tenant" }],
    ["parent_not_visible", 'column "project" of "public.task" names a row that does not exist or cannot be read', { table: "task", column: "project" }],
  ])("reads %s from the DETAIL, with the column as the field", async (code, message, rest) => {
    serve(postgrest(message, { code, ...rest }))
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "1")
    expect(isWriteRuleRefusal(error)).toBe(true)
    expect(error).toBeInstanceOf(WriteRuleError)
    expect(error?.code).toBe(code)
    expect(error?.status).toBe(403)
    expect(error?.field).toBe(rest.column)
    expect(error?.message).toBe(message)
    if (error instanceof WriteRuleError) expect(error.table).toBe(rest.table)
  })

  it("reads record_not_visible with the key and no field", async () => {
    serve(postgrest('record 7 of "public.interface" does not exist or cannot be read', { code: "record_not_visible", table: "interface", key: "7" }))
    const { error } = await client().from("interface").update({ name: "x" }).eq("id", "7")
    expect(isWriteRuleRefusal(error)).toBe(true)
    expect(error?.code).toBe("record_not_visible")
    expect(error?.field).toBeUndefined()
    if (error instanceof WriteRuleError) expect(error.key).toBe("7")
  })

  it("reads the same body when a gateway answers it with the code at the top", async () => {
    serve({ code: "immutable_column", message: "column cannot change", column: "name", table: "interface" })
    const { error } = await client().from("interface").insert({ name: "x" })
    expect(isWriteRuleRefusal(error)).toBe(true)
    expect(error?.field).toBe("name")
  })

  it("leaves an ordinary permission refusal alone", async () => {
    serve({ code: "42501", message: "permission denied for table interface", details: null })
    const { error } = await client().from("interface").insert({ name: "x" })
    expect(isWriteRuleRefusal(error)).toBe(false)
    expect(error?.code).toBe("42501")
  })

  it("reads one from rpc too", async () => {
    serve(postgrest("gone", { code: "record_not_visible", table: "interface", key: "7" }))
    const { error } = await client().rpc("anything")
    expect(isWriteRuleRefusal(error)).toBe(true)
  })

  it("reads one from a restore", async () => {
    serve(postgrest("gone", { code: "record_not_visible", table: "interface", key: "7" }))
    const { error } = await client().versions("interface").restore("7", 2)
    expect(isWriteRuleRefusal(error)).toBe(true)
  })
})

describe("a write rule's refusal through the nested route", () => {
  it("is recognised on the whole call", async () => {
    serve({ code: "parent_not_visible", message: "no such parent", table: "task", column: "project" })
    const { error } = await client().nested("task").create({ record: {}, children: {} })
    expect(isWriteRuleRefusal(error)).toBe(true)
    expect(error?.field).toBe("project")
  })

  it("is recognised on a child row, which it still names", async () => {
    serve({ error: "immutable_column", path: "fields.update[0]", column: "name", message: "cannot change" })
    const { error } = await client().nested("interface").update({ id: "1" }, { children: { fields: { update: [{ id: "f1", name: "x" }] } } })
    expect(isWriteRuleRefusal(error)).toBe(true)
    expect(error).toBeInstanceOf(NestedWriteError)
    if (error instanceof NestedWriteError) expect(error.row).toEqual({ relation: "fields", op: "update", index: 0 })
  })
})
