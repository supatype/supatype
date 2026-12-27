import { describe, expect, it } from "vitest"
import {
  appMcpChanges,
  appMcpDraft,
  formatSettingValue,
  publishingChanges,
  publishingDraft,
  realtimeChanges,
  realtimeDraft,
  SETTING_SOURCE_LABEL,
  SETTING_SOURCE_VARIANT,
  siteChanges,
  siteDraft,
} from "../src/lib/environment-settings.js"
import { entry, makeSnapshot } from "./environment-settings-fixture.js"

/**
 * The settings lib: source labels, draft conversion and the draft/save checks. Each change builder
 * returns only the keys whose draft differs from the effective value, and reports field errors
 * without producing a change for the invalid key.
 */

describe("setting source labels", () => {
  it("names each source for a Badge", () => {
    expect(SETTING_SOURCE_LABEL).toEqual({
      config: "Config file",
      studio: "Studio",
      mcp: "MCP",
      default: "Default",
    })
    expect(Object.keys(SETTING_SOURCE_VARIANT)).toEqual(["config", "studio", "mcp", "default"])
  })

  it("formats values for the config note beside an override", () => {
    expect(formatSettingValue(null)).toBe("not set")
    expect(formatSettingValue(true)).toBe("On")
    expect(formatSettingValue(false)).toBe("Off")
    expect(formatSettingValue([])).toBe("No roles (creators only)")
    expect(formatSettingValue([], "No other sites")).toBe("No other sites")
    expect(formatSettingValue(["admin", "editor"])).toBe("admin, editor")
    expect(formatSettingValue(300)).toBe("300")
    expect(formatSettingValue({ perUserInFlight: 2 })).toBe('{"perUserInFlight":2}')
  })
})

describe("drafts", () => {
  it("turns a snapshot section into editable fields", () => {
    const snapshot = makeSnapshot({
      appMcp: {
        enabled: entry(true),
        name: entry<string | null>("Acme"),
        instructions: entry<string | null>(null),
        consentUrl: entry<string | null>("https://acme.test/consent"),
        dynamicRegistration: entry(false),
        limits: entry({ perUserInFlight: 2 }),
      },
      publishing: { draftVisibility: entry(["editor", "admin"]) },
      realtime: { channels: entry<"open" | "declared">("declared"), recheckSeconds: entry(120) },
    })
    const app = appMcpDraft(snapshot.appMcp)
    expect(app).toEqual({
      enabled: true,
      name: "Acme",
      instructions: "",
      consentUrl: "https://acme.test/consent",
      dynamicRegistration: false,
      limits: { perUserInFlight: "2", perUserPerMinute: "", perProjectInFlight: "" },
    })
    expect(publishingDraft(snapshot.publishing).draftVisibility).toEqual(["admin", "editor"])
    expect(realtimeDraft(snapshot.realtime)).toEqual({ channels: "declared", recheckSeconds: "120" })
  })
})

describe("app MCP changes", () => {
  it("is clean when the draft matches the effective values", () => {
    const snapshot = makeSnapshot()
    const check = appMcpChanges(snapshot.appMcp, appMcpDraft(snapshot.appMcp))
    expect(check).toEqual({ changes: [], errors: {}, dirty: false })
  })

  it("builds only changed keys and trims text, with blank optional text clearing to null", () => {
    const snapshot = makeSnapshot({
      appMcp: {
        name: entry<string | null>("Old", { source: "studio" }),
        instructions: entry<string | null>("Keep", { source: "config", locked: true, configValue: "Keep" }),
        limits: entry({ perUserInFlight: 2 }),
      },
    })
    const draft = {
      ...appMcpDraft(snapshot.appMcp),
      enabled: true,
      name: "  Acme  ",
      consentUrl: "https://acme.test/consent",
      limits: { perUserInFlight: "2", perUserPerMinute: "5", perProjectInFlight: "" },
    }
    const check = appMcpChanges(snapshot.appMcp, draft)
    expect(check.errors).toEqual({})
    expect(check.dirty).toBe(true)
    expect(check.changes).toEqual([
      { section: "appMcp", key: "enabled", value: true },
      { section: "appMcp", key: "name", value: "Acme" },
      { section: "appMcp", key: "consentUrl", value: "https://acme.test/consent" },
      { section: "appMcp", key: "limits", value: { perUserInFlight: 2, perUserPerMinute: 5 } },
    ])
    const cleared = appMcpChanges(snapshot.appMcp, { ...appMcpDraft(snapshot.appMcp), name: "  " })
    expect(cleared.changes).toEqual([{ section: "appMcp", key: "name", value: null }])
  })

  it("refuses a consent URL that is not http or https and keeps the rest of the field errors apart", () => {
    const snapshot = makeSnapshot()
    const check = appMcpChanges(snapshot.appMcp, {
      ...appMcpDraft(snapshot.appMcp),
      consentUrl: "ftp://acme.test/consent",
      limits: { perUserInFlight: "0", perUserPerMinute: "1.5", perProjectInFlight: "many" },
    })
    expect(check.dirty).toBe(true)
    expect(check.changes).toEqual([])
    expect(check.errors["consentUrl"]).toContain("absolute http(s) address")
    expect(check.errors["limits.perUserInFlight"]).toContain("whole number of at least 1")
    expect(check.errors["limits.perUserPerMinute"]).toContain("whole number of at least 1")
    expect(check.errors["limits.perProjectInFlight"]).toContain("whole number of at least 1")
  })

  it("removes a limit key when its field is cleared", () => {
    const snapshot = makeSnapshot({ appMcp: { limits: entry({ perUserInFlight: 2, perProjectInFlight: 4 }) } })
    const check = appMcpChanges(snapshot.appMcp, {
      ...appMcpDraft(snapshot.appMcp),
      limits: { perUserInFlight: "", perUserPerMinute: "", perProjectInFlight: "4" },
    })
    expect(check.changes).toEqual([{ section: "appMcp", key: "limits", value: { perProjectInFlight: 4 } }])
  })
})

describe("publishing changes", () => {
  it("is clean when the draft matches the effective values", () => {
    const snapshot = makeSnapshot()
    const check = publishingChanges(snapshot.publishing, publishingDraft(snapshot.publishing))
    expect(check).toEqual({ changes: [], errors: {}, dirty: false })
  })

  it("builds changed TTLs, roles and scope, keeping roles in canonical order", () => {
    const snapshot = makeSnapshot()
    const check = publishingChanges(snapshot.publishing, {
      ...publishingDraft(snapshot.publishing),
      draftVisibility: ["viewer", "admin"],
      previewDefaultTtl: "600",
      previewAllowProjectScope: false,
    })
    expect(check.errors).toEqual({})
    expect(check.changes).toEqual([
      { section: "publishing", key: "draftVisibility", value: ["admin", "viewer"] },
      { section: "publishing", key: "previewDefaultTtl", value: 600 },
      { section: "publishing", key: "previewAllowProjectScope", value: false },
    ])
  })

  it("refuses non-whole TTLs, a default above both maxima and unknown roles", () => {
    const snapshot = makeSnapshot()
    const invalid = publishingChanges(snapshot.publishing, {
      ...publishingDraft(snapshot.publishing),
      previewDefaultTtl: "abc",
      previewMaxRecordTtl: "0",
      previewMaxProjectTtl: "1.5",
      draftVisibility: ["anon"],
    })
    expect(invalid.changes).toEqual([])
    expect(invalid.errors["previewDefaultTtl"]).toContain("whole number")
    expect(invalid.errors["previewMaxRecordTtl"]).toContain("at least 1")
    expect(invalid.errors["previewMaxProjectTtl"]).toContain("whole number")
    expect(invalid.errors["draftVisibility"]).toBe('Unknown Studio role "anon".')

    const tooLong = publishingChanges(snapshot.publishing, {
      ...publishingDraft(snapshot.publishing),
      previewDefaultTtl: "700000",
    })
    expect(tooLong.errors["previewDefaultTtl"]).toBe("Default preview lifetime cannot exceed the longer maximum (604800 seconds).")
  })
})

describe("realtime changes", () => {
  it("is clean when the draft matches and builds valid changes", () => {
    const snapshot = makeSnapshot()
    expect(realtimeChanges(snapshot.realtime, realtimeDraft(snapshot.realtime))).toEqual({
      changes: [],
      errors: {},
      dirty: false,
    })
    const check = realtimeChanges(snapshot.realtime, { channels: "declared", recheckSeconds: " 120 " })
    expect(check.errors).toEqual({})
    expect(check.changes).toEqual([
      { section: "realtime", key: "channels", value: "declared" },
      { section: "realtime", key: "recheckSeconds", value: 120 },
    ])
  })

  it.each([
    ["abc", "whole number"],
    ["0", "from 1 to 86400"],
    ["86401", "from 1 to 86400"],
    ["1.5", "whole number"],
  ])("refuses recheckSeconds %s with a message naming the range", (raw, message) => {
    const snapshot = makeSnapshot()
    const check = realtimeChanges(snapshot.realtime, { channels: "open", recheckSeconds: raw })
    expect(check.errors["recheckSeconds"]).toContain(message)
    expect(check.changes).toEqual([])
    expect(check.dirty).toBe(true)
  })
})

describe("hosted site changes", () => {
  const section = { frameAncestors: entry(["https://partner.example.com"]) }
  const check = (frameAncestors: string) => siteChanges(section, { frameAncestors })
  const sent = (frameAncestors: string) => check(frameAncestors).changes.map((change) => change.value)

  it("is clean when the draft matches, however it is spaced", () => {
    expect(siteDraft(section)).toEqual({ frameAncestors: "https://partner.example.com" })
    expect(check("https://partner.example.com").dirty).toBe(false)
    expect(check("\n https://Partner.example.com/ \n").dirty).toBe(false)
  })

  it("sends the whole list, normalised, with each origin once", () => {
    expect(check("https://a.example/\nHTTPS://B.example\nhttps://a.example").changes).toEqual([
      { section: "site", key: "frameAncestors", value: ["https://a.example", "https://b.example"] },
    ])
    expect(sent("")).toEqual([[]])
    expect(sent("*")).toEqual([["*"]])
  })

  it("refuses what is not an origin, and more than 50", () => {
    for (const bad of ["a.example", "https://a.example/page", "https://a;script-src", "ftp://a.example", "'none'"]) {
      expect(check(bad).changes, bad).toEqual([])
      expect(check(bad).errors["frameAncestors"], bad).toMatch(/is not an origin/)
    }
    const many = (count: number): string => Array.from({ length: count }, (_, i) => `https://s${i}.example`).join("\n")
    expect(check(many(51)).errors["frameAncestors"]).toBe("List at most 50 origins.")
    expect(sent(many(50))).toHaveLength(1)
  })
})
