import { afterEach, describe, expect, it, vi } from "vitest"
import type { IntegrationMap } from "@supatype/types"

const sent = vi.hoisted(() => ({
  calls: [] as Array<{ method?: string; path: string; body?: unknown }>,
  fail: undefined as undefined | { status: number; message: string; code?: string; details?: Record<string, unknown> },
  answer: { kept: [] as string[], missing: [] as string[] },
}))
vi.mock("../src/target-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/target-client.js")>()
  return {
    ...actual,
    targetFetch: async (_base: string, _prefix: string, opts: { method?: string; path: string; body?: unknown }) => {
      sent.calls.push(opts)
      if (sent.fail !== undefined) throw new actual.TargetApiError(sent.fail.message, sent.fail.status, sent.fail.code, sent.fail.details)
      return sent.answer
    },
  }
})

const { pushIntegrationSecrets } = await import("../src/integrations/secrets-push.js")

/**
 * A push sends the values behind `env("NAME")` to Cloud, once each definition names them. A name this
 * machine lacks is not sent (the control plane keeps its stored value, or refuses), and no value is
 * ever printed, whatever the server echoes back.
 */
const VALUE = "shpss_supersecretvalue1234"
const acme: IntegrationMap = {
  acme: {
    name: "acme",
    events: {
      signature: { style: "hmac-base64", header: "x-sig", secret: { env: ["ACME_SECRET"] } },
      id: { header: "x-id" },
      topic: { header: "x-topic" },
      keepHeaders: [],
      maxBytes: 1024,
    },
    signIn: {
      verify: { alg: "HS256", secret: { env: ["ACME_SIGNIN_SECRET"] } },
      issuer: "*",
      audience: "x",
      subject: ["sub"],
      leewaySeconds: 30,
      sessionLifetimeSeconds: 86400,
    },
  },
}
const target = (mode: "cloud" | "self-host" | "local" | "direct") =>
  ({ mode, environment: "production", projectRef: "demo", apiBaseUrl: "https://api.example.test", apiPrefix: "/api/v1", token: "key", link: null }) as const

const said: string[] = []
function capture(): void {
  said.length = 0
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
}

afterEach(() => {
  sent.calls.length = 0
  sent.fail = undefined
  sent.answer = { kept: [], missing: [] }
  process.exitCode = undefined
  vi.restoreAllMocks()
})

describe("pushIntegrationSecrets with a site rebuild target", () => {
  it("sends the target's secret with the integrations' and lists its name, so the stored one is not deleted", async () => {
    capture()
    const failed = await pushIntegrationSecrets(acme, target("cloud"), { ACME_SECRET: VALUE, SITE_GITHUB_TOKEN: "ghp_tokenvalue" }, ["SITE_GITHUB_TOKEN"])
    expect(failed).toBe(false)
    expect(sent.calls[0]?.body).toEqual({
      secrets: { ACME_SECRET: VALUE, SITE_GITHUB_TOKEN: "ghp_tokenvalue" },
      names: ["ACME_SECRET", "ACME_SIGNIN_SECRET", "SITE_GITHUB_TOKEN"],
    })
  })

  it("sends the target's name alone for a project with no integration definitions", async () => {
    capture()
    await pushIntegrationSecrets({}, target("cloud"), { SITE_GITHUB_TOKEN: "ghp_tokenvalue" }, ["SITE_GITHUB_TOKEN"])
    expect(sent.calls[0]?.body).toEqual({ secrets: { SITE_GITHUB_TOKEN: "ghp_tokenvalue" }, names: ["SITE_GITHUB_TOKEN"] })
  })

  it("warns, for a stack this machine runs, about a target secret with no value, naming it and no value", async () => {
    capture()
    await pushIntegrationSecrets({}, target("local"), {}, ["SITE_GITHUB_TOKEN"])
    expect(sent.calls).toHaveLength(0)
    expect(said.join("\n")).toContain("SITE_GITHUB_TOKEN is not set; the site rebuild target will not be reached")
  })
})

describe("pushIntegrationSecrets to Cloud", () => {
  it("sends the values it has and every name the definitions use, to the environment's integrations route", async () => {
    capture()
    const failed = await pushIntegrationSecrets(acme, target("cloud"), { ACME_SECRET: VALUE })
    expect(failed).toBe(false)
    expect(sent.calls).toHaveLength(1)
    expect(sent.calls[0]?.method).toBe("PUT")
    expect(sent.calls[0]?.path).toMatch(/\/environments\/production\/integrations\/secrets$/)
    expect(sent.calls[0]?.body).toEqual({ secrets: { ACME_SECRET: VALUE }, names: ["ACME_SECRET", "ACME_SIGNIN_SECRET"] })
  })

  it("says which names kept their stored value, without any value", async () => {
    capture()
    sent.answer = { kept: ["ACME_SIGNIN_SECRET"], missing: [] }
    await pushIntegrationSecrets(acme, target("cloud"), { ACME_SECRET: VALUE })
    expect(said.join("\n")).toContain("ACME_SIGNIN_SECRET is not set here, keeping the one stored")
    expect(said.join("\n")).not.toContain(VALUE)
  })

  it("fails the step naming the missing variable when Cloud has no value for it either", async () => {
    capture()
    sent.fail = { status: 422, message: "No value", code: "missing_secret", details: { missing: ["ACME_SIGNIN_SECRET"] } }
    const failed = await pushIntegrationSecrets(acme, target("cloud"), { ACME_SECRET: VALUE })
    expect(failed).toBe(true)
    expect(process.exitCode).toBe(1)
    expect(said.join("\n")).toContain("ACME_SIGNIN_SECRET is not set here and no value is stored")
    expect(said.join("\n")).not.toContain(VALUE)
  })

  it("takes a value out of an error the server echoed back", async () => {
    capture()
    sent.fail = { status: 500, message: `could not store ${VALUE}` }
    expect(await pushIntegrationSecrets(acme, target("cloud"), { ACME_SECRET: VALUE })).toBe(true)
    expect(said.join("\n")).not.toContain(VALUE)
    expect(said.join("\n")).toContain("could not store ***")
  })

  it("sends nothing for a project with no integration definitions", async () => {
    expect(await pushIntegrationSecrets({}, target("cloud"), {})).toBe(false)
    expect(sent.calls).toEqual([])
  })
})

describe("pushIntegrationSecrets to a stack this machine does not run", () => {
  it("sends nothing to a linked self-host server, whose .env this machine cannot see", async () => {
    capture()
    expect(await pushIntegrationSecrets(acme, target("self-host"), {})).toBe(false)
    expect(sent.calls).toEqual([])
    expect(said).toEqual([])
  })
})

describe("pushIntegrationSecrets to this machine's own stack", () => {
  it.each(["local", "direct"] as const)("warns for each name with no value in a %s push and sends nothing", async (mode) => {
    capture()
    expect(await pushIntegrationSecrets(acme, target(mode), { ACME_SECRET: VALUE })).toBe(false)
    expect(sent.calls).toEqual([])
    expect(said.join("\n")).toContain("ACME_SIGNIN_SECRET is not set; integration acme will refuse signed requests")
    expect(said.join("\n")).not.toContain("ACME_SECRET is not set")
    expect(said.join("\n")).not.toContain(VALUE)
  })
})
