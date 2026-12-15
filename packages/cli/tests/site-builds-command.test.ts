import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { tempProject } from "./support/command-run.js"
import { projectConfig } from "./support/project-config.js"

const configState = vi.hoisted(() => ({ config: null as SupatypeProjectConfig | null }))
vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadConfig: () => configState.config ?? projectConfig(),
}))

const { rebuildNow, showRebuilds } = await import("../src/commands/site-rebuild.js")
const { waitForSiteBuild } = await import("../src/site-builds.js")
const { resolveTarget } = await import("../src/resolve-target.js")

let project: { dir: string; remove: () => void }
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const said: string[] = []

const ID = "6f9c2c1e-6a1b-4f43-9d1e-2b6f3c1d8a88"
const buildRow = (over: Record<string, unknown> = {}) => ({
  id: ID,
  status: "queued",
  trigger: "manual",
  sourceSha256: "a".repeat(64),
  createdAt: "2026-12-15T10:00:00Z",
  startedAt: null,
  finishedAt: null,
  durationSeconds: null,
  exitCode: null,
  log: null,
  deploymentVersion: null,
  error: null,
  ...over,
})

const cloudState = {
  target: { kind: "supatype" },
  watching: ["Post"],
  paused: false,
  nextVisibleAt: null,
  limitPerHour: 10,
}

beforeEach(() => {
  project = tempProject("site-builds-command")
  writeFileSync(join(project.dir, "supatype.config.ts"), "export default {}\n")
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const env = { name: "production", apiUrl: "https://acme.supatype.dev", linkedAt: "2026-01-01T00:00:00Z" }
  writeFileSync(
    join(project.dir, ".supatype", "link.json"),
    JSON.stringify({
      version: 1,
      kind: "cloud",
      projectRef: "acme",
      defaultEnvironment: "production",
      cloudApiUrl: "https://cp.example",
      token: "user-jwt",
      environments: { production: env, staging: { ...env, name: "staging" } },
    }),
  )
  configState.config = projectConfig({ build: { rebuild: { target: { kind: "supatype" } } } })
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
  vi.stubEnv("SUPATYPE_TOKEN", "")
  said.length = 0
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
  vi.spyOn(process, "cwd").mockReturnValue(project.dir)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  process.exitCode = undefined
  project.remove()
})

describe("supatype site rebuild for the supatype target", () => {
  it("posts to /site/builds and normalises a buildId answer", async () => {
    fetchMock.mockResolvedValue(json({ data: { buildId: ID, status: "queued" } }, 202))
    const made = await rebuildNow(project.dir, { env: "staging" })
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe("https://cp.example/api/v1/projects/acme/site/builds")
    expect(init?.method).toBe("POST")
    expect(new Headers(init?.headers).get("X-Supatype-Environment")).toBe("staging")
    expect(made.id).toBe(ID)
    expect(made.status).toBe("queued")
    expect(said.join("\n")).toContain(`Build ${ID} requested.`)
  })

  it("passes --source as sourceSha256", async () => {
    fetchMock.mockResolvedValue(json({ data: buildRow() }, 202))
    await rebuildNow(project.dir, { source: "b".repeat(64) })
    const init = fetchMock.mock.calls[0]?.[1]
    expect(JSON.parse(String(init?.body))).toEqual({ sourceSha256: "b".repeat(64) })
  })

  it("with --wait polls the builds list until succeeded", async () => {
    vi.useFakeTimers()
    fetchMock
      .mockResolvedValueOnce(json({ data: buildRow({ status: "queued" }) }, 202))
      .mockResolvedValueOnce(json({ data: { builds: [buildRow({ status: "queued" })] } }))
      .mockResolvedValueOnce(json({ data: [buildRow({ status: "running" })] }))
      .mockResolvedValueOnce(json({ data: { builds: [buildRow({ status: "succeeded", deploymentVersion: "v3", durationSeconds: 42 })] } }))
    const pending = rebuildNow(project.dir, { wait: true })
    await vi.advanceTimersByTimeAsync(20_000)
    const last = await pending
    expect(last.status).toBe("succeeded")
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://cp.example/api/v1/projects/acme/site/builds",
      "https://cp.example/api/v1/projects/acme/site/builds?limit=100",
      "https://cp.example/api/v1/projects/acme/site/builds?limit=100",
      "https://cp.example/api/v1/projects/acme/site/builds?limit=100",
    ])
    expect(said.join("\n")).toContain("running: building")
    expect(said.join("\n")).toContain("succeeded: built and deployed")
    expect(process.exitCode).toBeUndefined()
  })

  it("with --wait exits 1 on failed, cancelled or superseded and prints the log tail", async () => {
    for (const status of ["failed", "cancelled", "superseded"]) {
      process.exitCode = undefined
      fetchMock.mockReset()
      fetchMock
        .mockResolvedValueOnce(json({ data: buildRow({ status: "queued" }) }, 202))
        .mockResolvedValueOnce(json({ data: { builds: [buildRow({ status, error: "exit 1", log: "npm ERR!\nboom\n" })] } }))
      await rebuildNow(project.dir, { wait: true })
      expect(process.exitCode).toBe(1)
      expect(said.join("\n")).toContain(`Build ${ID}`)
      if (status === "failed") expect(said.join("\n")).toContain("  boom")
    }
  })
})

describe("waitForSiteBuild", () => {
  it("stops at its timeout and returns the last row seen", async () => {
    fetchMock.mockImplementation(async () => json({ data: { builds: [buildRow({ status: "running" })] } }))
    let now = 0
    const target = resolveTarget(project.dir, {})
    const heard: string[] = []
    const last = await waitForSiteBuild(target, ID, (seen) => heard.push(seen.status), { now: () => now, sleep: async (ms) => void (now += ms) }, 12_000)
    expect(last.status).toBe("running")
    expect(heard).toEqual(["running"])
  })
})

describe("supatype site rebuilds for the supatype target", () => {
  it("lists build statuses from /site/builds", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ data: { state: cloudState, rebuilds: [] } }))
      .mockResolvedValueOnce(
        json({
          data: {
            builds: [
              buildRow({ status: "succeeded", deploymentVersion: "v4", startedAt: "2026-12-15T10:00:05Z" }),
              buildRow({ id: "second", status: "running", sourceSha256: "c".repeat(64) }),
            ],
          },
        }),
      )
    await showRebuilds(project.dir, { limit: "5" })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://cp.example/api/v1/projects/acme/site/rebuilds?limit=5",
      "https://cp.example/api/v1/projects/acme/site/builds?limit=5",
    ])
    const out = said.join("\n")
    expect(out).toContain("Target: supatype")
    expect(out).toContain("succeeded")
    expect(out).toContain("deployed v4")
    expect(out).toContain("running")
    expect(out).toContain("cccccccc")
  })
})
