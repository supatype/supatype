import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { ConnectionDecl, IntegrationDefinition } from "@supatype/types"
import { compileIntegrations } from "../src/integrations/compile.js"
import { buildIntegrationMaps } from "../src/integrations/deploy-maps.js"
import { integrationHandlerNames } from "../src/integrations/handler-names.js"
import { readHookUpload } from "../src/hook-upload.js"
import { projectConfig } from "./support/project-config.js"

/** A connection whose key a person pastes into Studio: what it compiles to, and the hooks it needs. */
const connection = (): ConnectionDecl => ({
  obtain: "pasted",
  setup: "pay-setup",
  catchUp: { handler: "pay-catch-up", every: "24h" },
  display: {
    title: "Pay",
    summary: "Takes payments.",
    keyName: "Restricted key",
    keyUrl: "https://pay.example.com/keys",
    steps: ["Open the page", "Copy the key"],
    permissions: [{ name: "Products", level: "Write" }],
    listen: "pay listen --to {eventsUrl}",
  },
  baseUrl: "https://api.pay.example.com",
})
const definition = (changes: Record<string, unknown> = {}): IntegrationDefinition => ({
  name: "pay",
  connection: { ...connection(), ...changes },
})
const compile = (def: unknown) => compileIntegrations([def])["pay"]
const refusal = (changes: Record<string, unknown>): (() => unknown) => () => compile(definition(changes))

describe("a pasted connection", () => {
  it("compiles to what the server reads, with the wait in seconds", () => {
    expect(compile(definition())?.connection).toEqual({
      obtain: "pasted",
      setup: "pay-setup",
      catchUp: { handler: "pay-catch-up", everySeconds: 86400 },
      display: connection().display,
      response: expect.any(Object) as unknown,
      baseUrl: "https://api.pay.example.com",
      apply: { header: "Authorization", format: "Bearer {key}" },
    })
  })

  it("needs a setup hook and something to show", () => {
    expect(refusal({ setup: undefined })).toThrow('integration "pay".connection.setup: is required')
    expect(refusal({ display: undefined })).toThrow('integration "pay".connection.display: must be an object')
    expect(refusal({ display: { title: "Pay", keyName: "Key" } })).toThrow("connection.display.keyUrl: is required")
  })

  it("does not take the settings of a key that comes another way", () => {
    for (const key of ["keyUrl", "key", "exchange", "renew", "swap", "response", "budget", "session"]) {
      expect(refusal({ [key]: {} })).toThrow(`connection.${key}: does not apply to obtain: "pasted"`)
    }
    expect(() => compile({ ...definition(), tenantPattern: "^x$" })).toThrow("tenantPattern: does not apply")
  })

  it("keeps its own settings off every other connection", () => {
    for (const key of ["setup", "catchUp", "display", "siteAddress"]) {
      const fixed = { name: "pay", connection: { obtain: "static", key: "env(K)", baseUrl: "https://x", [key]: "y" } }
      expect(() => compile(fixed)).toThrow(`connection.${key}: is only for obtain: "pasted"`)
    }
  })

  it("asks for the site's address only when told to", () => {
    expect(compile(definition({ siteAddress: true }))?.connection).toMatchObject({ siteAddress: true })
    expect(compile(definition({ siteAddress: false }))?.connection).not.toHaveProperty("siteAddress")
    expect(refusal({ siteAddress: "https://shop.example.com" })).toThrow("connection.siteAddress: must be true or false")
  })

  it("links only to an https page", () => {
    for (const keyUrl of ["http://pay.example.com", "javascript:alert(1)", "keys"]) {
      expect(refusal({ display: { ...connection().display, keyUrl } })).toThrow("display.keyUrl: must be an https address")
    }
  })

  it("refuses a catch-up the server would: no handler, or more often than hourly", () => {
    expect(refusal({ catchUp: { handler: "x", every: "59m" } })).toThrow('catchUp.every: must be "1h" or longer')
    expect(refusal({ catchUp: { every: "1h" } })).toThrow("catchUp.handler: is required")
    expect(refusal({ catchUp: { handler: "x", every: "1h" } })).not.toThrow()
  })

  it("refuses permissions that are not a name and a level", () => {
    const shown = (permissions: unknown) => refusal({ display: { ...connection().display, permissions } })
    expect(shown("all")).toThrow("display.permissions: must be a list")
    expect(shown([{ name: "Products" }])).toThrow("display.permissions[0].level: is required")
  })
})

describe("the hooks integrations name", () => {
  let cwd = ""
  const addHook = (name: string): void => {
    mkdirSync(join(cwd, "hooks", name), { recursive: true })
    writeFileSync(join(cwd, "hooks", name, "index.ts"), "export default () => new Response('ok')\n")
  }
  const withEvents = (): IntegrationDefinition => ({
    ...definition(),
    events: {
      signature: { style: "hmac-hex", header: "X-S", secret: "env(S)" },
      id: { body: "id" },
      topic: { body: "type" },
      handlers: { paid: "pay-event", refunded: "pay-event" },
    },
  })
  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "supatype-pasted-"))
    mkdirSync(join(cwd, "integrations", "pay"), { recursive: true })
    writeFileSync(join(cwd, "integrations", "pay", "index.ts"), "")
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  const AST = { astVersion: 2, models: [] }
  const maps = () => buildIntegrationMaps(cwd, projectConfig(), AST, () => ({ exitCode: 0, stdout: JSON.stringify(withEvents()), stderr: "" }))

  it("are listed once each", () => {
    expect(integrationHandlerNames(maps().maps)).toEqual(["pay-catch-up", "pay-event", "pay-setup"])
  })

  it("are said to be missing when the project lacks them", () => {
    addHook("pay-event")
    addHook("pay-setup")
    expect(maps().warnings).toEqual([expect.stringContaining('names the hook "pay-catch-up"')])
    addHook("pay-catch-up")
    expect(maps().warnings).toEqual([])
  })

  it("are sent to a server reached over the network, though no table names them", () => {
    for (const name of ["pay-event", "pay-setup", "pay-catch-up"]) addHook(name)
    const upload = readHookUpload(cwd, join(cwd, "hooks"), AST, "entry", integrationHandlerNames(maps().maps))
    expect(upload?.handlers.map((handler) => handler.name)).toEqual(["pay-catch-up", "pay-event", "pay-setup"])
    expect(upload?.failed).toEqual([])
  })
})
