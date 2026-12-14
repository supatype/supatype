import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { tempProject } from "./support/command-run.js"
import { projectConfig } from "./support/project-config.js"
import { stateLines } from "../src/site-rebuild-format.js"

/**
 * `supatype site rebuild` and `site rebuilds`: the same path shape on every host
 * (`/projects/:ref/site/rebuilds`), the route JSON of the build contract, and `--wait` reading the
 * row until it is over.
 */
vi.mock("../src/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), loadConfig: () => projectConfig() }))

const { rebuildNow, showRebuilds, testTarget, resumeTrigger, parseLimit } = await import("../src/commands/site-rebuild.js")
const { waitForRebuild } = await import("../src/site-rebuilds.js")
const { resolveTarget } = await import("../src/resolve-target.js")

let project: { dir: string; remove: () => void }
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const said: string[] = []

const ID = "0f9c2c1e-6a1b-4f43-9d1e-2b6f3c1d8a77"
const row = (over: Record<string, unknown> = {}) => ({
  id: ID, status: "pending", reason: "manual", sites: "all", changes: {}, scheduled: 0,
  firstChangeAt: "2026-12-13T10:00:00Z", lastChangeAt: "2026-12-13T10:00:00Z", heldUntil: null, attempts: 0,
  sentAt: null, targetStatus: null, error: null, deploymentVersion: null, deployedAt: null, requestedBy: "cli",
  createdAt: "2026-12-13T10:00:00Z", ...over,
})

beforeEach(() => {
  project = tempProject("site-rebuild-command")
  writeFileSync(join(project.dir, "supatype.config.ts"), "export default {}\n")
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const env = { name: "production", apiUrl: "https://acme.supatype.dev", linkedAt: "2026-01-01T00:00:00Z" }
  writeFileSync(join(project.dir, ".supatype", "link.json"), JSON.stringify({
    version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: "production", cloudApiUrl: "https://cp.example", token: "user-jwt",
    environments: { production: env, staging: { ...env, name: "staging" } },
  }))
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
  vi.stubEnv("SUPATYPE_TOKEN", "")
  said.length = 0
  for (const stream of ["log", "warn", "error"] as const) vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  vi.spyOn(process, "cwd").mockReturnValue(project.dir)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  process.exitCode = undefined
  project.remove()
})

describe("supatype site rebuild", () => {
  it("posts to the rebuilds route for the environment and says the id", async () => {
    fetchMock.mockResolvedValue(json({ data: row() }, 202))
    const made = await rebuildNow(project.dir, { env: "staging" })
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe("https://cp.example/api/v1/projects/acme/site/rebuilds")
    expect(init?.method).toBe("POST")
    expect(new Headers(init?.headers).get("X-Supatype-Environment")).toBe("staging")
    expect(made.id).toBe(ID)
    expect(said.join("\n")).toContain(`Rebuild ${ID} requested.`)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("refuses an answer that is not a rebuild row", async () => {
    fetchMock.mockResolvedValue(json({ data: { id: ID } }, 202))
    await expect(rebuildNow(project.dir, {})).rejects.toThrow()
  })

  it("with --wait reads the row until it is deployed", async () => {
    vi.useFakeTimers()
    fetchMock
      .mockResolvedValueOnce(json({ data: row() }, 202))
      .mockResolvedValueOnce(json({ data: row({ status: "pending" }) }))
      .mockResolvedValueOnce(json({ data: row({ status: "sent", sentAt: "2026-12-13T10:01:00Z", targetStatus: 204 }) }))
      .mockResolvedValueOnce(json({ data: row({ status: "deployed", deploymentVersion: "v12" }) }))
    const pending = rebuildNow(project.dir, { wait: true })
    await vi.advanceTimersByTimeAsync(20_000)
    const last = await pending
    vi.useRealTimers()
    expect(last.status).toBe("deployed")
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://cp.example/api/v1/projects/acme/site/rebuilds",
      `https://cp.example/api/v1/projects/acme/site/rebuilds/${ID}`,
      `https://cp.example/api/v1/projects/acme/site/rebuilds/${ID}`,
      `https://cp.example/api/v1/projects/acme/site/rebuilds/${ID}`,
    ])
    expect(process.exitCode).toBeUndefined()
  })

  it("with --wait exits 1 when the target refused it", async () => {
    vi.useFakeTimers()
    fetchMock
      .mockResolvedValueOnce(json({ data: row() }, 202))
      .mockResolvedValueOnce(json({ data: row({ status: "failed", targetStatus: 404, error: "not found" }) }))
    const pending = rebuildNow(project.dir, { wait: true })
    await vi.advanceTimersByTimeAsync(10_000)
    await pending
    vi.useRealTimers()
    expect(process.exitCode).toBe(1)
    expect(said.join("\n")).toContain("your build target refused the request (not found)")
  })
})

describe("waitForRebuild", () => {
  it("stops at its limit and returns the last row seen", async () => {
    fetchMock.mockImplementation(async () => json({ data: row({ status: "sent" }) }))
    let now = 0
    const target = resolveTarget(project.dir, {})
    const heard: string[] = []
    const last = await waitForRebuild(target, ID, (seen) => heard.push(seen.status), { now: () => now, sleep: async (ms) => void (now += ms) }, 12_000)
    expect(last.status).toBe("sent")
    expect(heard).toEqual(["sent"])
  })
})

describe("how the state names a webhook target", () => {
  const state = (target: { kind: "webhook"; host?: string; urlEnv?: string }): Parameters<typeof stateLines>[0] => ({ target, watching: ["Post"], paused: false, nextVisibleAt: null, limitPerHour: 0 })

  it("shows the host only, and where an env URL is read from", () => {
    expect(stateLines(state({ kind: "webhook", host: "api.netlify.com" }))[0]).toBe("Target: webhook api.netlify.com")
    expect(stateLines(state({ kind: "webhook", host: "api.vercel.com", urlEnv: "BUILD_HOOK" }))[0]).toBe("Target: webhook api.vercel.com (from env BUILD_HOOK)")
    expect(stateLines(state({ kind: "webhook", urlEnv: "BUILD_HOOK" }))[0]).toBe("Target: webhook (from env BUILD_HOOK)")
  })
})

describe("supatype site rebuilds", () => {
  it("prints the state and one line per rebuild", async () => {
    fetchMock.mockResolvedValue(json({
      data: {
        state: { target: { kind: "github", repo: "acme/site" }, watching: ["Post"], paused: true, nextVisibleAt: null, limitPerHour: 10 },
        rebuilds: [row({ status: "deployed", reason: "changes", changes: { Post: { insert: 3, update: 1, delete: 0 } }, deploymentVersion: "v12", sentAt: "2026-12-13T10:01:00Z" })],
      },
    }))
    await showRebuilds(project.dir, { limit: "5" })
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://cp.example/api/v1/projects/acme/site/rebuilds?limit=5")
    const out = said.join("\n")
    expect(out).toContain("Target: github acme/site")
    expect(out).toContain("Watching: Post")
    expect(out).toContain("Paused after repeated failures")
    expect(out).toContain("Limit: 10 rebuilds an hour")
    expect(out).toContain("Post +3 ~1")
    expect(out).toContain("deployed v12")
  })

  it("refuses a limit the server would", () => {
    expect(parseLimit(undefined)).toBe(20)
    expect(parseLimit("200")).toBe(200)
    for (const bad of ["0", "201", "x", "1.5"]) expect(() => parseLimit(bad)).toThrow("--limit must be a whole number from 1 to 200")
  })
})

describe("supatype site rebuild test and resume", () => {
  it("test says the target accepted it, and posts to /test", async () => {
    fetchMock.mockResolvedValue(json({ data: { outcome: "delivered", status: 204 } }))
    await testTarget(project.dir, {})
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://cp.example/api/v1/projects/acme/site/rebuilds/test")
    expect(said.join("\n")).toContain("The target accepted the test request (HTTP 204)")
    expect(process.exitCode).toBeUndefined()
  })

  it("test exits 1 when the target refused it", async () => {
    fetchMock.mockResolvedValue(json({ data: { outcome: "final", status: 404 } }))
    await testTarget(project.dir, {})
    expect(process.exitCode).toBe(1)
    expect(said.join("\n")).toContain("refused the test request (HTTP 404)")
  })

  it("resume posts to /resume", async () => {
    fetchMock.mockResolvedValue(json({ data: { paused: false } }))
    await resumeTrigger(project.dir, {})
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://cp.example/api/v1/projects/acme/site/rebuilds/resume")
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST")
  })
})
