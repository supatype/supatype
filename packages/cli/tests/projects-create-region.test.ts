import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runCommand, tempProject } from "./support/command-run.js"

/**
 * `supatype projects create` defaulted to region eu-fsn and offered eu-fsn, eu-nbg and eu-hel, while
 * Cloud only takes eu-hel: every create without `--region eu-hel` came back "HTTP 400 Bad Request:
 * Request body does not have the expected fields". The CLI keeps no region list now. It sends a
 * region only when one is asked for, checks it against GET /regions first, and asks for the regions
 * at most once per run.
 */
interface Call {
  method: string
  path: string
  body: unknown
}

const calls = vi.hoisted(() => ({ made: [] as Call[] }))
const answers = vi.hoisted(() => ({
  regions: { regions: ["eu-hel"], default: "eu-hel" } as unknown,
  initialPassword: undefined as string | undefined,
}))

vi.mock("../src/cloud-credentials.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/cloud-credentials.js")>()),
  loadCloudCredentials: () => ({ version: 1, apiUrl: "http://api.lvh.me:18680", accessToken: "spt_stored", updatedAt: "" }),
}))
vi.mock("../src/target-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/target-client.js")>()),
  targetFetch: async (
    _base: string,
    _prefix: string,
    opts: { method: string; path: string; body?: unknown },
    guard: (value: unknown) => boolean,
  ) => {
    calls.made.push({ method: opts.method, path: opts.path, body: opts.body })
    // The one round trip, so two callers asking at once both see the request in flight.
    await Promise.resolve()
    const answer = answerFor(opts.path, opts.body)
    if (!guard(answer)) throw new Error(`Unexpected response from ${opts.path}`)
    return answer
  },
}))

const answerFor = vi.hoisted(() => (path: string, body: unknown): unknown => {
  if (path === "/organisations") return [{ id: "org-acme", name: "Acme", slug: "acme" }]
  if (path === "/regions") return answers.regions
  const sent = typeof body === "object" && body !== null ? body : {}
  const name = "name" in sent ? sent.name : undefined
  const region = "region" in sent ? sent.region : "eu-hel"
  const password = answers.initialPassword
  if (password === undefined) return { name, slug: "my-app", status: "provisioning", region }
  return {
    name,
    slug: "my-app",
    status: "provisioning",
    region,
    databasePassword: password,
    databaseConnection: {
      session: `postgresql://abc12345_role.abc12345:${password}@db.supatype.io:5432/abc12345?sslmode=require`,
      transaction: `postgresql://abc12345_role.abc12345:${password}@db.supatype.io:6432/abc12345?sslmode=require`,
    },
  }
})

let cloud: typeof import("../src/commands/cloud.js")
let dir: { dir: string; remove: () => void }

beforeEach(async () => {
  // A fresh module each time, so the regions one test asked for are not reused by the next.
  vi.resetModules()
  cloud = await import("../src/commands/cloud.js")
  dir = tempProject("projects-create-region")
  calls.made = []
  answers.regions = { regions: ["eu-hel"], default: "eu-hel" }
  answers.initialPassword = undefined
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
}, 30_000)

afterEach(() => {
  vi.unstubAllEnvs()
  dir.remove()
})

function run(...argv: string[]): ReturnType<typeof runCommand> {
  return runCommand(cloud.registerCloud, ["projects", ...argv], dir.dir)
}

const creates = (): Call[] => calls.made.filter((call) => call.method === "POST" && call.path === "/projects")
const regionCalls = (): Call[] => calls.made.filter((call) => call.path === "/regions")

describe("projects create", () => {
  it("sends no region or tier when none is asked for, and leaves the choice to Cloud", async () => {
    const result = await run("create", "my-app")
    expect(result.exitCode).toBeUndefined()
    expect(creates().map((call) => call.body)).toEqual([{ name: "my-app" }])
    expect(regionCalls()).toEqual([])
    expect(result.output).toContain("in eu-hel")
  })

  it("sends a region Cloud offers", async () => {
    const result = await run("create", "my-app", "--region", "eu-hel")
    expect(result.exitCode).toBeUndefined()
    expect(creates().map((call) => call.body)).toEqual([{ name: "my-app", region: "eu-hel" }])
  })

  it("refuses a region Cloud does not offer before creating anything, naming the ones it does", async () => {
    answers.regions = { regions: ["eu-hel", "us-east"], default: "eu-hel" }
    const result = await run("create", "my-app", "--region", "eu-fsn")
    expect(result.exitCode).toBe(1)
    expect(creates()).toEqual([])
    expect(result.output).toContain('Unknown region "eu-fsn". Available regions: eu-hel, us-east')
  })

  it("prints the initial database password and gateway connection strings once when Cloud returns them", async () => {
    answers.initialPassword = "initial-password-value"
    const result = await run("create", "my-app")
    expect(result.exitCode).toBeUndefined()
    expect(result.output).toContain("Initial database password (shown once; save it now):")
    expect(result.output).toContain("initial-password-value")
    expect(result.output).toContain(`postgresql://abc12345_role.abc12345:initial-password-value@db.supatype.io:5432/abc12345?sslmode=require`)
    expect(result.output).toContain(`postgresql://abc12345_role.abc12345:initial-password-value@db.supatype.io:6432/abc12345?sslmode=require`)
    expect(result.output).toContain("It cannot be viewed again")
  })

  it("prints no password section when Cloud returns none", async () => {
    const result = await run("create", "my-app")
    expect(result.output).not.toContain("Initial database password")
  })

  it("no longer takes --tier: the project takes its organisation's tier", async () => {
    await expect(run("create", "my-app", "--tier", "pro")).rejects.toThrow(/unknown option '--tier'/)
  })
})

describe("projects regions", () => {
  it("lists what GET /regions answers and marks the default", async () => {
    answers.regions = { regions: ["eu-hel", "us-east"], default: "eu-hel" }
    const result = await run("regions")
    expect(result.output).toMatch(/eu-hel\s+\(default\)/)
    expect(result.output).toContain("us-east")
  })
})

describe("cloudRegions", () => {
  const config = { apiUrl: "http://api.lvh.me:18680", token: "spt_stored" }

  it("asks once however many callers want the regions, in flight or answered", async () => {
    const [first, second] = await Promise.all([cloud.cloudRegions(config), cloud.cloudRegions(config)])
    const third = await cloud.cloudRegions(config)
    expect(first).toEqual({ regions: ["eu-hel"], default: "eu-hel" })
    expect(second).toBe(first)
    expect(third).toBe(first)
    expect(regionCalls()).toHaveLength(1)
  })

  it("forgets a failed request, so the next caller asks again", async () => {
    answers.regions = { unexpected: true }
    await expect(cloud.cloudRegions(config)).rejects.toThrow()
    answers.regions = { regions: ["eu-hel"], default: "eu-hel" }
    await expect(cloud.cloudRegions(config)).resolves.toEqual({ regions: ["eu-hel"], default: "eu-hel" })
    expect(regionCalls()).toHaveLength(2)
  })
})
