import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
  assertSupported,
  capabilityRefusal,
  ENGINE_MIN_FOR_OWNERSHIP,
  EngineProbeFailed,
  identityColumnsNeed,
  legacyFeatures,
  LEGACY_OWNERSHIP_FEATURES,
  OwnershipUnsupportedError,
  parseCapabilities,
  probeCapabilities,
  schemaFeatureNeeds,
  type Capabilities,
  type EngineProbe,
} from "../src/engine-ownership-gate.js"
import { isJsonObject } from "@supatype/shared"
import { parseJsonAs } from "./support/json.js"

const ALL = ["adopt_keys", "adopt_none", "release", "reclaim", "rebaseline", "accept_access_drift", "overwrite_drift", "engine_busy"]

/** An engine that answers `capabilities` and `--version` as given (null: exits non-zero). */
function engine(answers: { capabilities?: string | null; version?: string | null }): EngineProbe & { calls: string[][] } {
  const calls: string[][] = []
  const probe: EngineProbe = (args) => {
    calls.push([...args])
    const out = args[0] === "capabilities" ? answers.capabilities : answers.version
    return out === null || out === undefined ? { status: 2, stdout: "" } : { status: 0, stdout: out }
  }
  return Object.assign(probe, { calls })
}

describe("probeCapabilities()", () => {
  it("reads the engine's own `capabilities` answer, after any log lines", () => {
    const probe = engine({ capabilities: `starting\n${JSON.stringify({ features: ALL })}` })
    const caps = probeCapabilities(probe)
    expect([...caps.features].sort()).toEqual([...ALL].sort())
    expect(caps.source).toBe("engine")
    expect(probe.calls).toEqual([["capabilities"]])
  })

  it("falls back to the version for a binary from before the subcommand", () => {
    const ledger = probeCapabilities(engine({ capabilities: null, version: "supatype-engine 0.7.1" }))
    expect([...ledger.features].sort()).toEqual([...LEGACY_OWNERSHIP_FEATURES].sort())
    // Came with `capabilities`, so an engine without the subcommand cannot have them.
    expect(ledger.features.has("accept_access_drift")).toBe(false)
    expect(ledger.features.has("adopt_none")).toBe(false)

    const older = probeCapabilities(engine({ capabilities: null, version: "supatype-engine 0.6.0" }))
    expect(older.features.size).toBe(0)
  })

  it("throws when the engine answers neither: it never ran, which is not supporting nothing (C03)", () => {
    expect(() => probeCapabilities(engine({ capabilities: null, version: null }))).toThrow(EngineProbeFailed)
    expect(() => probeCapabilities(engine({ capabilities: "not json", version: null }))).toThrow(/did not run/)
  })
})

describe("legacyFeatures()", () => {
  it("is the ledger's flags from its first release on, a pre-release included", () => {
    expect(ENGINE_MIN_FOR_OWNERSHIP).toBe("0.7.0")
    expect(legacyFeatures("supatype-engine 0.7.0-rc.1").size).toBe(LEGACY_OWNERSHIP_FEATURES.length)
    expect(legacyFeatures("supatype-engine 1.2.3").has("rebaseline")).toBe(true)
    expect(legacyFeatures("supatype-engine 0.6.9").size).toBe(0)
    expect(legacyFeatures("garbage").size).toBe(0)
  })
})

describe("parseCapabilities()", () => {
  it("is the feature list, or undefined for anything else", () => {
    expect(parseCapabilities({ features: ["release", 3] })).toEqual(new Set(["release"]))
    expect(parseCapabilities({})).toBeUndefined()
    expect(parseCapabilities(null)).toBeUndefined()
  })
})

describe("capabilityRefusal() / assertSupported()", () => {
  const server: Capabilities = { features: new Set(["release"]), source: "server" }
  const binary: Capabilities = { features: new Set(), source: "engine" }

  it("says which flag the server cannot take and to update it", () => {
    expect(capabilityRefusal({ feature: "release", flag: "--release" }, server)).toBeUndefined()
    expect(capabilityRefusal({ feature: "reclaim", flag: "--reclaim" }, server)).toBe(
      "this server does not support --reclaim; update it",
    )
    expect(capabilityRefusal({ feature: "overwrite_drift", flag: "--overwrite-drift" }, binary)).toContain(
      "this Supatype engine does not support --overwrite-drift; update it",
    )
  })

  it("throws for the first need not covered, naming it", () => {
    expect(() => assertSupported(server, [{ feature: "release", flag: "--release" }])).not.toThrow()
    try {
      assertSupported(server, [
        { feature: "release", flag: "--release" },
        { feature: "adopt_none", flag: "--adopt-none" },
      ])
      expect.unreachable()
    } catch (err) {
      if (!(err instanceof OwnershipUnsupportedError)) throw err
      expect(err.need.feature).toBe("adopt_none")
      expect(err.message).toBe("this server does not support --adopt-none; update it")
    }
  })
})

/** A schema with an identity column and a generated one. */
const NUMBERED = {
  models: [
    {
      name: "Post",
      fields: {
        id: { kind: "integer", identity: "always" },
        title: { kind: "text" },
        title_lower: { kind: "text", generated: { expression: "lower(title)", stored: true } },
      },
    },
  ],
}

describe("identityColumnsNeed()", () => {
  it("names the fields the database fills, and needs nothing for a schema without one", () => {
    expect(identityColumnsNeed(NUMBERED)).toEqual([
      { feature: "identity_columns", flag: "identity and generated columns (Post.id, Post.title_lower)" },
    ])
    expect(identityColumnsNeed({ models: [{ name: "Post", fields: { title: { kind: "text" } } }] })).toEqual([])
    expect(identityColumnsNeed({})).toEqual([])
  })

  it("is refused by an engine or a server without identity_columns, saying to update it or do it by hand", () => {
    const [need] = identityColumnsNeed(NUMBERED)
    expect(capabilityRefusal(need!, { features: new Set(ALL), source: "server" })).toBe(
      "this server does not support identity and generated columns (Post.id, Post.title_lower); update it, or declare those fields as plain columns and make the change in the database yourself",
    )
    expect(capabilityRefusal(need!, { features: new Set(), source: "engine" })).toContain(
      "update it (`supatype update`, or pin versions.engine to a newer release), or declare those fields as plain columns",
    )
    expect(capabilityRefusal(need!, { features: new Set(["identity_columns"]), source: "server" })).toBeUndefined()
  })
})

describe("targetSchemaPush() against a server", () => {
  // Loaded before any test stubs `fetch`: its import graph reaches Ink, whose layout engine fetches
  // its own WebAssembly from a `data:` URL as it loads, and that call would land in a stub that
  // counts the requests sent to the server.
  beforeAll(async () => {
    await import("../src/resolve-target.js")
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    ;(await import("../src/resolve-target.js")).forgetServerCapabilities()
  })

  function selfHost() {
    return {
      mode: "self-host" as const,
      environment: "prod",
      projectRef: "app",
      apiBaseUrl: "http://cp.test",
      apiPrefix: "/platform/v1" as const,
      token: "t",
      link: null,
    }
  }

  function reply(status: number, json: unknown) {
    return { ok: status >= 200 && status < 300, status, statusText: "", json: async () => json, text: async () => JSON.stringify(json) }
  }

  it("refuses --overwrite-drift on a server without the capabilities route, and never sends the push", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/schema/capabilities") ? reply(404, { error: "not_found" }) : reply(200, { data: {} }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaPush } = await import("../src/resolve-target.js")
    await expect(targetSchemaPush(selfHost(), {}, { cwd: process.cwd(), overwriteDrift: true })).rejects.toThrow(
      "this server does not support --overwrite-drift; update it",
    )
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      "http://cp.test/platform/v1/projects/app/schema/capabilities",
    ])
  })

  it("refuses when the server's engine does not list the feature", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(200, { data: { features: ["release"] } })),
    )
    const { targetSchemaPush } = await import("../src/resolve-target.js")
    await expect(targetSchemaPush(selfHost(), {}, { cwd: process.cwd(), overwriteDrift: true })).rejects.toThrow(
      "this server does not support --overwrite-drift",
    )
  })

  it("sends overwrite_drift, the engine's own name, once the server supports it", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) =>
      url.endsWith("/schema/capabilities") ? reply(200, { data: { features: ALL } }) : reply(200, { data: { status: "applied" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaPush } = await import("../src/resolve-target.js")
    await targetSchemaPush(selfHost(), {}, { cwd: process.cwd(), overwriteDrift: true })
    const push = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/schema/push"))!
    const body = parseJsonAs(String(push[1]?.body), isJsonObject)
    expect(body["overwrite_drift"]).toBe(true)
    expect(body).not.toHaveProperty("overwriteDrift")
  })

  it("never sends identity or generated columns to a server whose engine does not read them", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/schema/capabilities") ? reply(200, { data: { features: ALL } }) : reply(200, { data: {} }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaPush, targetSchemaDiff } = await import("../src/resolve-target.js")
    await expect(targetSchemaPush(selfHost(), NUMBERED, { cwd: process.cwd() })).rejects.toThrow(
      "this server does not support identity and generated columns (Post.id, Post.title_lower); update it",
    )
    await expect(targetSchemaDiff(selfHost(), NUMBERED)).rejects.toThrow("identity and generated columns")
    expect(fetchMock.mock.calls.every((c) => String(c[0]).endsWith("/schema/capabilities"))).toBe(true)
  })

  it("sends them once the server lists identity_columns", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) =>
      url.endsWith("/schema/capabilities")
        ? reply(200, { data: { features: [...ALL, "identity_columns"] } })
        : reply(200, { data: { status: "applied" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaPush } = await import("../src/resolve-target.js")
    await targetSchemaPush(selfHost(), NUMBERED, { cwd: process.cwd() })
    const push = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/schema/push"))!
    const sent: unknown = JSON.parse(String(push[1]?.body))
    expect(sent).toHaveProperty("ast", NUMBERED)
  })

  it("does not ask for capabilities when no ownership flag is sent", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: { body?: string }) => reply(200, { data: { status: "applied" } }))
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaPush } = await import("../src/resolve-target.js")
    await targetSchemaPush(selfHost(), {}, { cwd: process.cwd() })
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(["http://cp.test/platform/v1/projects/app/schema/push"])
    const body = parseJsonAs(String(fetchMock.mock.calls[0]![1]?.body), isJsonObject)
    expect(body).not.toHaveProperty("overwrite_drift")
  })

  it("doctor --rebaseline --accept-access-drift sends accept_access_drift, and is refused where unsupported", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) =>
      url.endsWith("/schema/capabilities")
        ? reply(200, { data: { features: ["rebaseline", "overwrite_drift"] } })
        : reply(200, { data: { missing: [], staleManaged: [], unmanagedDrift: [] } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { forgetServerCapabilities, targetSchemaDoctor } = await import("../src/resolve-target.js")
    // A server whose engine predates the rename: rebaseline yes, accepting access drift no.
    await expect(targetSchemaDoctor(selfHost(), {}, { rebaseline: true, acceptAccessDrift: true })).rejects.toThrow(
      "this server does not support --accept-access-drift; update it",
    )
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/schema/doctor"))).toBe(false)

    // The server is updated; its earlier answer is forgotten (as it is after CAPABILITIES_TTL_MS).
    forgetServerCapabilities()
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/schema/capabilities")
        ? reply(200, { data: { features: ALL } })
        : reply(200, { data: { missing: [], staleManaged: [], unmanagedDrift: [] } }),
    )
    await targetSchemaDoctor(selfHost(), {}, { rebaseline: true, acceptAccessDrift: true })
    const sent = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/schema/doctor"))!
    const body = parseJsonAs(String(sent[1]?.body), isJsonObject)
    expect(body).toMatchObject({ rebaseline: true, accept_access_drift: true })
    expect(body).not.toHaveProperty("overwrite_drift")
  })

  it("doctor --rebaseline sends the previewed keys, and is refused, never sent unkeyed, without rebaseline_keys (F29)", async () => {
    const KEYS = ["policy:note.note_select", "check:posts.posts_title_bounds"]
    const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) =>
      url.endsWith("/schema/capabilities")
        ? reply(200, { data: { features: ALL } })
        : reply(200, { data: { missing: [], staleManaged: [], unmanagedDrift: [] } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { forgetServerCapabilities, targetSchemaDoctor } = await import("../src/resolve-target.js")
    // A server whose engine records whatever drift there is when it runs.
    await expect(targetSchemaDoctor(selfHost(), {}, { rebaseline: true, keys: KEYS })).rejects.toThrow(
      "this server does not support --rebaseline (recording only the drift the preview showed); update it",
    )
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/schema/doctor"))).toBe(false)

    forgetServerCapabilities()
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/schema/capabilities")
        ? reply(200, { data: { features: [...ALL, "rebaseline_keys"] } })
        : reply(200, { data: { missing: [], staleManaged: [], unmanagedDrift: [] } }),
    )
    await targetSchemaDoctor(selfHost(), {}, { rebaseline: true, keys: KEYS })
    const sent = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/schema/doctor"))!
    expect(JSON.parse(String(sent[1]?.body))).toMatchObject({ rebaseline: true, keys: KEYS })
  })

  it("a plain doctor sends no keys and asks for nothing", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: { body?: string }) =>
      reply(200, { data: { missing: [], staleManaged: [], unmanagedDrift: [] } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const { targetSchemaDoctor } = await import("../src/resolve-target.js")
    await targetSchemaDoctor(selfHost(), {}, { keys: ["policy:note.note_select"] })
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(["http://cp.test/platform/v1/projects/app/schema/doctor"])
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).not.toHaveProperty("keys")
  })
})

describe("schemaFeatureNeeds()", () => {
  const LOBBY = {
    models: [],
    channels: [{ name: "Lobby", pattern: "lobby", params: [], access: { join: { type: "authenticated" }, send: null, track: null } }],
  }

  it("needs private_channels for a declared channel or a stated mode, since an older engine drops both and enforces nothing", () => {
    expect(schemaFeatureNeeds(LOBBY)).toEqual([{ feature: "private_channels", flag: "realtime channels (Lobby)" }])
    expect(schemaFeatureNeeds({ models: [], realtime: { channels: "declared" } })).toEqual([
      { feature: "private_channels", flag: "realtime channels (realtime.channels)" },
    ])
    expect(schemaFeatureNeeds({ models: [] })).toEqual([])
  })

  it("is refused by an engine whose capabilities do not list private_channels, and keeps the identity need", () => {
    const needs = schemaFeatureNeeds({ ...NUMBERED, ...LOBBY, models: NUMBERED.models })
    expect(needs.map((need) => need.feature)).toEqual(["identity_columns", "private_channels"])
    expect(() => assertSupported({ features: new Set([...ALL, "identity_columns"]), source: "engine" }, needs)).toThrow(
      "this Supatype engine does not support realtime channels (Lobby)",
    )
    expect(() =>
      assertSupported({ features: new Set([...ALL, "identity_columns", "private_channels"]), source: "engine" }, needs),
    ).not.toThrow()
  })
})

describe("schemaFeatureNeeds() for emails", () => {
  const needs = schemaFeatureNeeds({ models: [], emails: ["bookingConfirmed", "newBooking"] })

  it("needs emails for a declared email, naming each, and nothing without one", () => {
    expect(needs).toEqual([{ feature: "emails", flag: "emails (bookingConfirmed, newBooking)" }])
    expect(schemaFeatureNeeds({ models: [], emails: [] })).toEqual([])
  })

  it("is refused by an engine without it, and accepted by one with it", () => {
    expect(() => assertSupported({ features: new Set(ALL), source: "engine" }, needs)).toThrow(
      "this Supatype engine does not support emails (bookingConfirmed, newBooking); update it",
    )
    expect(() => assertSupported({ features: new Set([...ALL, "emails"]), source: "engine" }, needs)).not.toThrow()
  })
})

describe("schemaFeatureNeeds() for queues", () => {
  const AST = { models: [], queues: [{ name: "send-welcome" }, { name: "resize" }] }

  it("needs queues for a declared queue, naming each", () => {
    expect(schemaFeatureNeeds(AST)).toEqual([{ feature: "queues", flag: "queues (send-welcome, resize)" }])
  })

  it("is refused by an engine or server without it, and accepted by one with it", () => {
    const needs = schemaFeatureNeeds(AST)
    expect(() => assertSupported({ features: new Set(ALL), source: "engine" }, needs)).toThrow(
      "this Supatype engine does not support queues (send-welcome, resize); update it",
    )
    expect(() => assertSupported({ features: new Set(ALL), source: "server" }, needs)).toThrow("this server does not support queues")
    expect(() => assertSupported({ features: new Set([...ALL, "queues"]), source: "engine" }, needs)).not.toThrow()
  })
})
