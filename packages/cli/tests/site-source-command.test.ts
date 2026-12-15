import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isJsonObject } from "@supatype/shared"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { runCommand, tempProject } from "./support/command-run.js"
import { projectConfig } from "./support/project-config.js"
import { mockSite, sendJson, type MockSite } from "./support/site-server.js"
import { readTarGz } from "../src/tar-reader.js"
import { registerSite } from "../src/commands/site.js"

const configState = vi.hoisted(() => ({ config: null as SupatypeProjectConfig | null }))
vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadConfig: () => configState.config ?? projectConfig(),
}))

const { pushSiteSource } = await import("../src/site-source.js")
const { pushSiteSourceCommand } = await import("../src/commands/site-source.js")

let project: { dir: string; remove: () => void }
let server: MockSite | null = null
const said: string[] = []

function writeProject(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const full = join(project.dir, path)
    mkdirSync(join(full, ".."), { recursive: true })
    writeFileSync(full, content)
  }
}

function linkCloud(base: string): void {
  const env = { name: "production", apiUrl: base, linkedAt: "2026-01-01T00:00:00Z" }
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  writeFileSync(
    join(project.dir, ".supatype", "link.json"),
    JSON.stringify({
      version: 1,
      kind: "cloud",
      projectRef: "demo",
      defaultEnvironment: "production",
      cloudApiUrl: base,
      token: "tok",
      orgId: "org-1",
      environments: { production: env, staging: { ...env, name: "staging" } },
    }),
  )
}

const sourceHandler = () => (req: { method: string; url: string }, res: Parameters<typeof sendJson>[0]) => {
  if (req.method === "PUT" && req.url === "/api/v1/projects/demo/site/source") {
    sendJson(res, 200, {
      data: { sourceSha256: "a".repeat(64), fileCount: 3, sizeBytes: 120, approved: false, pendingApproval: true },
    })
    return
  }
  sendJson(res, 404, { error: "not_found", message: "not found" })
}

beforeEach(() => {
  project = tempProject("site-source-command")
  configState.config = projectConfig({
    project: { name: "demo" },
    build: { framework: "vite", directory: "web", spa: true },
  })
  writeProject({
    "README.md": "readme\n",
    "web/package.json": JSON.stringify({ name: "demo-site", dependencies: { vite: "^8.0.0" } }),
    "web/pnpm-lock.yaml": "lockfileVersion: 9\n",
    "web/src/main.ts": "console.log('site')\n",
    "web/node_modules/pkg/index.js": "ignored",
    ".env": "SECRET=1",
  })
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
  vi.stubEnv("SUPATYPE_TOKEN", "")
  said.length = 0
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
})

afterEach(async () => {
  if (server !== null) await server.close()
  server = null
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  project.remove()
})

describe("supatype site source push", () => {
  it("packs the project root and PUTs sourceBase64 and build settings with auth", async () => {
    server = await mockSite(sourceHandler())
    linkCloud(server.base)
    const pushed = await pushSiteSourceCommand(project.dir, { env: "staging" })
    expect(server.seen).toHaveLength(1)
    const req = server.seen[0]!
    expect(req.method).toBe("PUT")
    expect(req.url).toBe("/api/v1/projects/demo/site/source")
    expect(req.headers["authorization"]).toBe("Bearer tok")
    expect(req.headers["x-org-id"]).toBe("org-1")
    expect(req.headers["x-supatype-environment"]).toBe("staging")
    const body: unknown = JSON.parse(req.body.toString("utf8"))
    expect(isJsonObject(body)).toBe(true)
    if (!isJsonObject(body)) throw new Error("body was not JSON")
    expect(Object.keys(body).sort()).toEqual(["build", "sourceBase64"])
    expect(body["build"]).toEqual({
      framework: "vite",
      packageManager: "pnpm",
      buildCommand: "vite build",
      outputDirectory: "dist",
      directory: "web",
      spa: true,
    })
    const sourceBase64 = body["sourceBase64"]
    if (typeof sourceBase64 !== "string") throw new Error("sourceBase64 was not a string")
    const paths = readTarGz(Buffer.from(sourceBase64, "base64")).map((entry) => entry.path)
    expect(paths).toEqual(["README.md", "web/package.json", "web/pnpm-lock.yaml", "web/src/main.ts"])
    expect(pushed.sourceSha256).toBe("a".repeat(64))
    expect(pushed.compressedBytes).toBeGreaterThan(0)
    expect(pushed.pendingApproval).toBe(true)
    expect(said.join("\n")).toContain("Uploaded site source aaaaaaaaaaaa (3 files")
    expect(said.join("\n")).toContain("waiting for approval in Studio")
  })

  it("packs --dir relative to the project and sends the configured directory", async () => {
    server = await mockSite(sourceHandler())
    linkCloud(server.base)
    writeProject({ "site/index.html": "<html>site</html>", "site/main.js": "console.log(1)" })
    await pushSiteSource(project.dir, { dir: "site" })
    const req = server.seen[0]!
    const body: unknown = JSON.parse(req.body.toString("utf8"))
    if (!isJsonObject(body) || typeof body["sourceBase64"] !== "string") throw new Error("bad body")
    const paths = readTarGz(Buffer.from(body["sourceBase64"], "base64")).map((entry) => entry.path)
    expect(paths).toEqual(["index.html", "main.js"])
    expect(req.headers["x-supatype-environment"]).toBe("production")
  })

  it("refuses a target that is not linked to Supatype Cloud", async () => {
    mkdirSync(join(project.dir, ".supatype"), { recursive: true })
    writeFileSync(
      join(project.dir, ".supatype", "link.json"),
      JSON.stringify({
        version: 1,
        kind: "self-host",
        projectRef: "demo",
        defaultEnvironment: "production",
        token: "service-role",
        environments: { production: { name: "production", apiUrl: "https://stack.example", linkedAt: "2026-01-01T00:00:00Z" } },
      }),
    )
    await expect(pushSiteSource(project.dir, {})).rejects.toThrow("linked to Supatype Cloud")
  })

  it("runs through supatype site source push --dir", async () => {
    server = await mockSite(sourceHandler())
    linkCloud(server.base)
    writeProject({ "site/index.html": "<html>site</html>" })
    const run = await runCommand(registerSite, ["site", "source", "push", "--dir", "site"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(run.output).toContain("Uploaded site source aaaaaaaaaaaa")
    expect(server.seen[0]?.url).toBe("/api/v1/projects/demo/site/source")
  })
})
