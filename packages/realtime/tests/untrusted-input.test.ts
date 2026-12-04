import { describe, expect, it, vi } from "vitest"
import jwt from "jsonwebtoken"
import { parseClientMessage } from "../src/client-message.js"
import { verifyToken } from "../src/auth.js"
import { parseSchemaFilterMode } from "../src/env.js"
import { SlotRowDecoder } from "../src/replication.js"
import { insertRow } from "./fixtures/slot-rows.js"

/**
 * What arrives from outside the process is checked before a handler reads it: a client's frame, a
 * token's claims, an environment setting, the rows wal2json writes.
 */

describe("parseClientMessage", () => {
  it("reads each message a client sends", () => {
    expect(parseClientMessage(JSON.stringify({ type: "subscribe", channel: "room", event: "*", filter: { id: "eq.1" } })))
      .toEqual({ type: "subscribe", channel: "room", event: "*", filter: { id: "eq.1" } })
    expect(parseClientMessage(JSON.stringify({ type: "auth", token: "t" }))).toEqual({ type: "auth", token: "t" })
    expect(parseClientMessage(JSON.stringify({ type: "broadcast", channel: "c", event: "e", payload: {} })))
      .toEqual({ type: "broadcast", channel: "c", event: "e", payload: {} })
  })

  it.each([
    ["not JSON", "{"],
    ["an unknown type", JSON.stringify({ type: "shout", channel: "c" })],
    ["a subscribe with no channel", JSON.stringify({ type: "subscribe" })],
    ["an event no change has", JSON.stringify({ type: "subscribe", channel: "c", event: "insert" })],
    ["a filter value that is not a string", JSON.stringify({ type: "subscribe", channel: "c", filter: { id: 1 } })],
    ["a broadcast payload that is not an object", JSON.stringify({ type: "broadcast", channel: "c", event: "e", payload: "x" })],
    ["an auth with no token", JSON.stringify({ type: "auth" })],
  ])("refuses %s", (_label, frame) => {
    expect(parseClientMessage(frame)).toBeNull()
  })
})

describe("verifyToken", () => {
  const secret = "test-secret-test-secret-test-secret"

  it("reads a key that names no user, as the anon and service-role keys do", () => {
    expect(verifyToken(jwt.sign({ role: "anon" }, secret), secret)).toMatchObject({ role: "anon" })
  })

  it("refuses a token whose role is not a string", () => {
    expect(verifyToken(jwt.sign({ sub: "u", role: ["service_role"] }, secret), secret)).toBeNull()
  })
})

describe("parseSchemaFilterMode", () => {
  it("defaults to developer_only and reads both modes", () => {
    expect(parseSchemaFilterMode(undefined)).toBe("developer_only")
    expect(parseSchemaFilterMode("all")).toBe("all")
    expect(parseSchemaFilterMode("developer_only")).toBe("developer_only")
  })

  it("refuses anything else", () => {
    expect(() => parseSchemaFilterMode("everything")).toThrow(/SCHEMA_FILTER_MODE/)
  })
})

describe("SlotRowDecoder", () => {
  const posts = insertRow({ id: ["integer", 1] }, { table: "posts" })
  const noColumnName = JSON.stringify({ action: "I", schema: "public", table: "posts", columns: [{ type: "integer", value: 1 }] })

  it("keeps the row changes and drops a message row that names no table", () => {
    const decoder = new SlotRowDecoder()
    const message = JSON.stringify({ action: "M", transactional: true, prefix: "p", content: "c" })
    expect(decoder.read(message)).toBeNull()
    const change = decoder.read(posts)
    expect(`${change?.schema}.${change?.table}`).toBe("public.posts")
  })

  it.each([
    ["text that is not JSON", "{"],
    ["JSON that is not an object", "[1, 2]"],
    ["JSON that is not a row", JSON.stringify({ hello: "world" })],
    ["a row whose action is not a string", JSON.stringify({ action: 1 })],
    ["a row change with no schema", JSON.stringify({ action: "I", table: "posts", columns: [] })],
    ["a row change with no table", JSON.stringify({ action: "I", schema: "public", columns: [] })],
    ["a column entry that is not an object", JSON.stringify({ action: "I", schema: "public", table: "posts", columns: ["id"] })],
    ["a column that names no column", noColumnName],
    ["columns that are not a list", JSON.stringify({ action: "I", schema: "public", table: "posts", columns: { id: 1 } })],
    ["an identity entry that is not an object", JSON.stringify({ action: "D", schema: "public", table: "posts", identity: [null] })],
    ["a message row", JSON.stringify({ action: "M", transactional: true, prefix: "p", content: "c" })],
  ])("drops %s without throwing, and reads the next row", (_label, data) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const decoder = new SlotRowDecoder()
      expect(decoder.read(data)).toBeNull()
      expect(decoder.read(posts)?.table).toBe("posts")
    } finally {
      logged.mockRestore()
    }
  })
})
