import { describe, expect, it } from "vitest"
import { mergeProjectConfig, validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { mcpAppSettings } from "../src/mcp-app-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * `mcp.app` in `supatype.config.ts`: the project switch for the app MCP, checked when the config is
 * read. Off unless `enabled` is true, so a config without it behaves exactly as before.
 */
const config = (mcp?: unknown): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" },
      app: { mode: "none" },
      database: { provider: "docker" },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      ...(mcp !== undefined && { mcp }),
    },
    "supatype.config.ts",
  )

describe("mcp.app validation", () => {
  it("accepts every setting", () => {
    const app = { enabled: true, name: "Acme Tasks", instructions: "Manage tasks.", consentUrl: "https://app.acme.com/oauth/consent", dynamicRegistration: false }
    expect(config({ app }).mcp?.app).toEqual(app)
  })

  it("accepts a config with no mcp key", () => {
    expect(config().mcp).toBeUndefined()
  })

  it("refuses an mcp that is not an object", () => {
    expect(() => config("on")).toThrow("supatype.config.ts: mcp must be an object, as in { app: { enabled: true } }")
  })

  it("refuses a key that is not a setting", () => {
    expect(() => config({ app: { enable: true } })).toThrow("mcp.app.enable is not a setting")
    expect(() => config({ studio: {} })).toThrow("mcp.studio is not an mcp section (app)")
  })

  it("refuses enabled that is not true or false", () => {
    expect(() => config({ app: { enabled: "yes" } })).toThrow('mcp.app.enabled must be true or false, got "yes"')
  })

  it("refuses an empty name and empty instructions", () => {
    expect(() => config({ app: { name: " " } })).toThrow("mcp.app.name must be a non-empty string")
    expect(() => config({ app: { instructions: "" } })).toThrow("mcp.app.instructions must be a non-empty string")
  })

  it("refuses a consentUrl that is not an http(s) URL", () => {
    expect(() => config({ app: { consentUrl: "app.acme.com/consent" } })).toThrow("mcp.app.consentUrl must be an absolute http(s) URL")
    expect(() => config({ app: { consentUrl: "ftp://acme.com" } })).toThrow("mcp.app.consentUrl must be an http or https URL")
  })

  it("refuses dynamicRegistration that is not true or false", () => {
    expect(() => config({ app: { dynamicRegistration: 1 } })).toThrow("mcp.app.dynamicRegistration must be true or false, got 1")
  })
})

describe("mcpAppSettings", () => {
  it("says nothing for a config that does not enable it", () => {
    expect(mcpAppSettings(config())).toBeUndefined()
    expect(mcpAppSettings(config({ app: { enabled: false, name: "Acme" } }))).toBeUndefined()
    expect(mcpAppSettings(config({ app: { name: "Acme" } }))).toBeUndefined()
  })

  it("reads an enabled one, registration on unless switched off", () => {
    expect(mcpAppSettings(config({ app: { enabled: true } }))).toEqual({ enabled: true, dynamicRegistration: true })
    expect(mcpAppSettings(config({ app: { enabled: true, name: "A", dynamicRegistration: false } }))).toEqual({
      enabled: true,
      name: "A",
      dynamicRegistration: false,
    })
  })
})

describe("mcp in a local config", () => {
  it("merges over the base a field at a time", () => {
    const merged = mergeProjectConfig(config({ app: { enabled: true, name: "Acme" } }), { mcp: { app: { name: "Acme (dev)" } } })
    expect(merged.mcp?.app).toEqual({ enabled: true, name: "Acme (dev)" })
  })
})

describe("mcp.app.limits", () => {
  const limits = (value: unknown): SupatypeProjectConfig => config({ app: { enabled: true, limits: value } })

  it("accepts whole numbers of at least 1, each optional", () => {
    expect(limits({ perUserInFlight: 1, perUserPerMinute: 120, perProjectInFlight: 32 }).mcp?.app?.limits).toEqual({
      perUserInFlight: 1,
      perUserPerMinute: 120,
      perProjectInFlight: 32,
    })
    expect(limits({ perUserPerMinute: 5 }).mcp?.app?.limits).toEqual({ perUserPerMinute: 5 })
  })

  it.each([0, -3, 1.5, "4", null, Number.NaN, Number.POSITIVE_INFINITY])("refuses %p and says why and what to do", (bad) => {
    expect(() => limits({ perUserInFlight: bad })).toThrow(/mcp\.app\.limits\.perUserInFlight must be a whole number of at least 1.*Leave mcp\.app\.limits\.perUserInFlight out/s)
  })

  it("names the key that is wrong", () => {
    expect(() => limits({ perUserInFlight: 2, perProjectInFlight: 0 })).toThrow("mcp.app.limits.perProjectInFlight must be")
  })

  it("refuses an unknown limit and a non-object", () => {
    expect(() => limits({ perTeam: 3 })).toThrow("mcp.app.limits.perTeam is not a limit (perUserInFlight, perUserPerMinute, perProjectInFlight)")
    expect(() => limits(5)).toThrow("mcp.app.limits must be an object")
  })

  it("reaches the settings as manifest keys, and is absent when empty or unset", () => {
    expect(mcpAppSettings(limits({ perUserInFlight: 3 }))?.limits).toEqual({ per_user_in_flight: 3 })
    expect(mcpAppSettings(limits({}))).toEqual({ enabled: true, dynamicRegistration: true })
    expect(mcpAppSettings(config({ app: { enabled: true } }))).not.toHaveProperty("limits")
  })
})
