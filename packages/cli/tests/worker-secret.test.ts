import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { denoServeEnv } from "../src/commands/functions.js"
import { functionsServeDenoArgs, functionsWorkerEnv } from "../src/functions-worker-files.js"
import type { DenoRun } from "../src/deno-run.js"
import { workerDenyList } from "../src/worker-deny-list.js"
import { workerNetworkEnv } from "../src/worker-network-env.js"
import { nativeWorkerSecretSettings, WORKER_SECRET_ENV } from "../src/local-secrets.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { renderSelfHostCompose, writeSelfHostCompose } from "../src/self-host-compose.js"
import { assertServerSignsWorkerCalls, SERVER_MIN_FOR_WORKER_SECRET } from "../src/worker-secret-floor.js"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The functions worker refuses hooks, the log tail and the function list unless the server signed the
 * call with a per-project secret: compose gives it to those two and nothing else, and a server too old
 * to sign is refused before anything starts.
 */
const config = (mode: "standalone" | "dev", server?: string): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode },
      app: { mode: "none" as const },
      database: { provider: "docker" as const },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN, ...(server !== undefined && { server }) },
    },
    "supatype.config.ts",
  )

const dirs: string[] = []
function project(env: string): string {
  const dir = mkdtempSync(join(tmpdir(), "worker-secret-"))
  dirs.push(dir)
  writeFileSync(join(dir, ".env"), env)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("compose worker secret", () => {
  it.each(["standalone", "dev"] as const)("gives it to the server and the worker only (%s)", (mode) => {
    const compose = renderSelfHostCompose(config(mode))
    const line = "SUPATYPE_WORKER_SECRET: ${SUPATYPE_WORKER_SECRET:?SUPATYPE_WORKER_SECRET is missing from .env}"
    const holders = compose
      .split(/\n(?= {2}[a-z][a-z-]*:\n)/)
      .filter((block) => block.includes(line))
      .map((block) => /^ {2}([a-z-]+):/.exec(block)?.[1])
    expect(holders.sort()).toEqual(["functions-worker", "server"])
  })
})

describe("what function code may read", () => {
  it("has the stack's worker work out the secret files of the mounted project", () => {
    const compose = renderSelfHostCompose(config("standalone"))
    expect(compose).toContain("SUPATYPE_PROJECT_DIR: /project\n")
    expect(compose).not.toContain("SUPATYPE_FUNCTIONS_READ_PATHS")
  })

  it("has the local worker's own module list them for this project", () => {
    const calls: string[][] = []
    const list = workerDenyList("/bin/deno", "/cache/worker/main.ts", { cwd: "/p", env: { PORT: "1" } }, (bin, args, env) => {
      calls.push([bin, ...args, env["SUPATYPE_PROJECT_DIR"] ?? "", env["PORT"] ?? ""])
      return { status: 0, stdout: "/p/.env,/p/.env.local\n", stderr: "" }
    })
    expect(list).toBe("/p/.env,/p/.env.local")
    expect(calls).toEqual([["/bin/deno", "run", "--allow-read", "--allow-env", join("/cache/worker", "read-denials.ts"), "/p", "1"]])
  })

  it("starts nothing when they cannot be listed", () => {
    const failing = (): DenoRun => ({ status: 1, stdout: "", stderr: "boom" })
    expect(() => workerDenyList("deno", "/w/main.ts", { cwd: "/p", env: {} }, failing)).toThrow(/boom/)
  })

  it("asks the local worker's own module for the network settings an isolate starts with", () => {
    const calls: string[][] = []
    const launch = { denoBin: "/bin/deno", workerMain: "/cache/worker/main.ts", envFileArgs: ["--env-file=/p/.env"], env: { PORT: "1" } }
    const network = workerNetworkEnv(launch, (bin, args) => {
      calls.push([bin, ...args])
      return { status: 0, stdout: args.at(-1) === "values" ? '{"HTTP_PROXY":"http://proxy.example"}\n' : "HTTP_PROXY,http_proxy\n", stderr: "" }
    })
    expect(network).toEqual({ args: ["--ignore-env=HTTP_PROXY,http_proxy"], env: { SUPATYPE_NETWORK_ENV: '{"HTTP_PROXY":"http://proxy.example"}' } })
    expect(calls[0]).toEqual(["/bin/deno", "run", "--allow-env", "--env-file=/p/.env", join("/cache/worker", "network-env.ts")])
  })

  it("passes nothing about the network when functions share the worker's process", () => {
    const launch = { denoBin: "deno", workerMain: "/w/main.ts", envFileArgs: [], env: {} }
    expect(workerNetworkEnv(launch, () => ({ status: 0, stdout: "\n", stderr: "" }))).toEqual({ args: [], env: {} })
    expect(() => workerNetworkEnv(launch, () => ({ status: 1, stdout: "", stderr: "boom" }))).toThrow(/boom/)
  })

  it("passes the list to functions serve", () => {
    expect(functionsServeDenoArgs("main.ts", [], [], "/p/.env")).toContain("--deny-read=/p/.env")
    expect(functionsServeDenoArgs("main.ts", [], [], "").join(" ")).not.toContain("--deny-read")
  })

  it("hands per-function env, the key and routes to the worker in its startup snapshot", () => {
    const dir = project("")
    mkdirSync(join(dir, "functions", "hello"), { recursive: true })
    writeFileSync(join(dir, "functions", "hello", "index.ts"), "export default () => new Response('ok')\n")
    writeFileSync(join(dir, "functions", ".env.hello.local"), "OWN=1\n")
    const keyPath = join(dir, "key")
    writeFileSync(keyPath, "secret\n")
    const env = functionsWorkerEnv({
      cwd: dir,
      config: config("dev"),
      functionsDir: join(dir, "functions"),
      keyPath,
    })
    const snapshot: unknown = JSON.parse(env["SUPATYPE_FUNCTION_ENV_SNAPSHOT"] ?? "{}")
    expect(isRecord(snapshot)).toBe(true)
    if (!isRecord(snapshot)) throw new Error("snapshot is not an object")
    const dotenv = snapshot["dotenv"]
    expect(isRecord(dotenv)).toBe(true)
    if (isRecord(dotenv)) expect(Object.values(dotenv)).toEqual(["OWN=1\n"])
    expect(snapshot["serviceRoleKey"]).toBe("secret\n")

    const routes: unknown = JSON.parse(env["SUPATYPE_FUNCTION_ROUTES"] ?? "{}")
    expect(isRecord(routes)).toBe(true)
    if (!isRecord(routes)) throw new Error("routes is not an object")
    const functions = routes["functions"]
    expect(Array.isArray(functions)).toBe(true)
    if (Array.isArray(functions)) {
      expect(functions.map((route) => (isRecord(route) ? route["name"] : undefined))).toEqual(["hello"])
    }
  })
})

describe("the secret in .env", () => {
  it("is generated once for a project that predates it, and kept", () => {
    const dir = project("JWT_SECRET=abc\n")
    const first = nativeWorkerSecretSettings(dir)[WORKER_SECRET_ENV]
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(nativeWorkerSecretSettings(dir)[WORKER_SECRET_ENV]).toBe(first)
    expect(readFileSync(join(dir, ".env"), "utf8").match(/SUPATYPE_WORKER_SECRET=/g)).toHaveLength(1)
  })

  it("is generated by functions serve too", () => {
    const cwd = project("JWT_SECRET=abc\n")
    const env = denoServeEnv({ cwd, config: config("dev"), functionsDir: cwd, keyPath: undefined }, { port: "1", host: "127.0.0.1" })
    expect(env[WORKER_SECRET_ENV]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(readFileSync(join(cwd, ".env"), "utf8")).toContain(`SUPATYPE_WORKER_SECRET=${env[WORKER_SECRET_ENV]}`)
  })

  it("reaches functions serve, the shell's value winning", () => {
    const cwd = project("SUPATYPE_WORKER_SECRET=from-dot-env\n")
    const served = () => denoServeEnv({ cwd, config: config("dev"), functionsDir: cwd, keyPath: undefined }, { port: "1", host: "127.0.0.1" })
    expect(served()[WORKER_SECRET_ENV]).toBe("from-dot-env")
    vi.stubEnv(WORKER_SECRET_ENV, "from-shell")
    expect(served()[WORKER_SECRET_ENV]).toBe("from-shell")
  })
})

describe("the server floor", () => {
  const refusal = (server: string | undefined, image?: string): boolean => {
    vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exited") })
    vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      assertServerSignsWorkerCalls(config("dev", server), image)
      return false
    } catch {
      return true
    }
  }

  it("refuses a pin that cannot sign its calls", () => {
    expect(refusal("2.33.0")).toBe(true)
    expect(refusal("v2.7.0")).toBe(true)
  })

  it("reads the version tag of a server image set in place of the release's", () => {
    expect(refusal(undefined, "supatype/server:v2.33.0")).toBe(true)
    expect(refusal("2.99.0", "ghcr.io/supatype/server:2.33.0@sha256:abc")).toBe(true)
    expect(refusal("2.33.0", "supatype/server:v2.34.0")).toBe(false)
  })

  // Compose falls back to the older name, so an old image named there skipped the check.
  it.each([
    ["the shell", "", "supatype/server:v2.33.0"],
    [".env", "SUPATYPE_AUTH_IMAGE=supatype/server:v2.33.0\n", undefined],
  ])("reads the older image variable from %s", (_from, env, shell) => {
    vi.stubEnv("SUPATYPE_AUTH_IMAGE", shell)
    vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exited") })
    const said = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(() => writeSelfHostCompose(project(env), config("standalone"))).toThrow("exited")
    expect(said.mock.calls.flat().join("\n")).toContain("supatype/server:v2.33.0 cannot call this release's functions worker")
  })

  it.each(["supatype/server:local-dev", "supatype/server@sha256:abc", "acme/server:v1.0.0"])("allows the image %s", (image) => {
    expect(refusal(undefined, image)).toBe(false)
  })

  it.each([undefined, SERVER_MIN_FOR_WORKER_SECRET, "v2.99.0", "local", "latest"])("allows %s", (server) => {
    expect(refusal(server)).toBe(false)
  })
})
