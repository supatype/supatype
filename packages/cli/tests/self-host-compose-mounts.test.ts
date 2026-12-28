import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix, resolve, win32 } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { composeProjectName, writeSelfHostCompose } from "../src/self-host-compose.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { refreshFunctionsContext } from "../src/functions-context-refresh.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { isString } from "@supatype/shared"
import { parseJsonAs } from "./support/json.js"
import { SERVER_MIN_FOR_WORKER_SECRET } from "../src/worker-secret-floor.js"

/**
 * SA3: the generated compose file lives in `.supatype/self-host/`, and its bind mounts were written
 * relative to the project root. The CLI passes `--project-directory`, so its own runs resolved them
 * correctly, but compose resolves a relative path against the compose file's folder when that flag
 * is missing. A hand-run `docker compose -f .supatype/self-host/docker-compose.yml up server` then
 * mounted `.supatype/self-host` as the project: the server lost its admin config, manifest, API
 * config, functions and hooks (Studio said no schema had been pushed), and Docker created an empty
 * `.supatype/self-host/.supatype` on the host. Every host path is now absolute, so the file means
 * the same thing however compose is invoked.
 */

const config: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "standalone" },
  app: { mode: "none" },
  versions: { engine: "0.4.2", server: SERVER_MIN_FOR_WORKER_SECRET, postgres: "17.2", deno: DENO_RELEASE_PIN },
}

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function projectDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mounts-"))
  dirs.push(dir)
  return dir
}

/** A bind mount from the rendered file: where on the host, and where in the container. */
interface BindMount {
  source: string
  target: string
}

/** The value of a `key: value` line, without YAML quotes. */
function scalar(line: string, key: string): string | undefined {
  const match = new RegExp(`^\\s+(?:- )?${key}: (.+)$`).exec(line)
  if (match?.[1] === undefined) return undefined
  const raw = match[1].trim()
  return raw.startsWith("\"") ? parseJsonAs(raw, isString) : raw
}

/**
 * Every bind mount in a rendered compose file, in either syntax compose accepts: the short
 * `- source:target[:ro]` form or the long form with `source:` and `target:` keys. Named volumes
 * (a source with no path separator) are left out: compose owns where those live.
 */
function bindMounts(compose: string): BindMount[] {
  const mounts: BindMount[] = []
  const lines = compose.split("\n")
  lines.forEach((line, i) => {
    const source = scalar(line, "source")
    if (source !== undefined) {
      const target = lines.slice(i + 1, i + 4).map((l) => scalar(l, "target")).find((t) => t !== undefined)
      if (target !== undefined) mounts.push({ source, target })
      return
    }
    const short = /^\s+- "?((?:[A-Za-z]:)?[^:"]*):(\/[^:"]*)(?::ro)?"?$/.exec(line)
    if (short?.[1] !== undefined && short[2] !== undefined && /[/\\.]/.test(short[1])) {
      mounts.push({ source: short[1], target: short[2] })
    }
  })
  return mounts
}

function isAbsoluteAnywhere(path: string): boolean {
  return posix.isAbsolute(path) || win32.isAbsolute(path)
}

/** A host path as the test compares it: resolved, with one separator. */
function normalized(path: string): string {
  return resolve(path).replace(/\\/g, "/")
}

describe("self-host compose bind mounts (SA3)", () => {
  it("names every host path absolutely, so compose resolves it the same with or without --project-directory", () => {
    const cwd = projectDir()
    const out = writeSelfHostCompose(cwd, config)
    const mounts = bindMounts(readFileSync(out.composePath, "utf8"))

    expect(mounts.length).toBeGreaterThan(0)
    for (const mount of mounts) {
      expect(isAbsoluteAnywhere(mount.source), `${mount.source} -> ${mount.target}`).toBe(true)
    }
  })

  it("points each mount at the project's own files, not at the compose file's folder", () => {
    const cwd = projectDir()
    const out = writeSelfHostCompose(cwd, config)
    const byTarget = new Map(
      bindMounts(readFileSync(out.composePath, "utf8")).map((m) => [m.target, normalized(m.source)]),
    )

    expect(byTarget.get("/project")).toBe(normalized(cwd))
    expect(byTarget.get("/project/.supatype")).toBe(normalized(join(cwd, ".supatype")))
    expect(byTarget.get("/etc/kong/kong.yml")).toBe(normalized(out.kongPath))
    expect(byTarget.get("/etc/seaweedfs/s3.json")).toBe(normalized(out.s3ConfigPath))
  })

  it("follows a moved project: rendering again from the new folder names the new folder", () => {
    const before = projectDir()
    const after = projectDir()
    writeSelfHostCompose(before, config)
    const out = writeSelfHostCompose(after, config)
    const compose = readFileSync(out.composePath, "utf8")

    expect(compose).not.toContain(normalized(before))
    const projectMount = bindMounts(compose).find((m) => m.target === "/project")
    expect(projectMount && normalized(projectMount.source)).toBe(normalized(after))
  })

  it("names the compose project, so a hand-run compose command reaches this stack rather than a new one", () => {
    const out = writeSelfHostCompose(projectDir(), config)
    const compose = readFileSync(out.composePath, "utf8")

    expect(compose).toMatch(new RegExp(`^name: ${composeProjectName(config.project.name)}$`, "m"))
  })
})

/** Every `NAME: value` line for one variable across the rendered file. */
function envValues(compose: string, name: string): string[] {
  return compose
    .split("\n")
    .map((line) => new RegExp(`^\\s+${name}: (.+)$`).exec(line)?.[1]?.trim())
    .filter((value): value is string => value !== undefined)
}

/**
 * The stack mounts the project at /project, and the worker, the server and the control plane were
 * all told the functions were at /project/functions whatever `functions.path` said, so a project
 * keeping them in `api/functions` had every function answer 404.
 */
describe("self-host compose functions directory", () => {
  it("points the worker, server and control plane at functions.path inside the project", () => {
    const cwd = projectDir()
    const out = writeSelfHostCompose(cwd, { ...config, functions: { path: "api/functions" } })
    const compose = readFileSync(out.composePath, "utf8")

    const values = [
      ...envValues(compose, "SUPATYPE_FUNCTIONS_ROOT"),
      ...envValues(compose, "SUPATYPE_DENO_FUNCTIONS_DIR"),
    ]
    expect(values.length).toBeGreaterThanOrEqual(4)
    for (const value of values) expect(value).toBe("/project/api/functions")
  })

  it("keeps /project/functions when functions.path is unset", () => {
    const out = writeSelfHostCompose(projectDir(), config)
    const compose = readFileSync(out.composePath, "utf8")
    for (const value of envValues(compose, "SUPATYPE_FUNCTIONS_ROOT")) expect(value).toBe("/project/functions")
  })

  it("follows the project root, where the hooks are too", () => {
    const cwd = projectDir()
    const out = writeSelfHostCompose(cwd, { ...config, supatype: { root: "backend" } })
    const compose = readFileSync(out.composePath, "utf8")
    for (const value of envValues(compose, "SUPATYPE_FUNCTIONS_ROOT")) expect(value).toBe("/project/backend/functions")
    // The worker serves hooks from there, and the control plane writes them there when a push sends them.
    expect(envValues(compose, "SUPATYPE_HOOKS_ROOT")).toEqual(["/project/backend/hooks", "/project/backend/hooks"])
  })

  it("refuses a functions.path outside the project, which the stack cannot mount", () => {
    expect(() => writeSelfHostCompose(projectDir(), { ...config, functions: { path: "../shared/functions" } })).toThrow(
      /functions\.path.*outside the project directory/,
    )
  })
})

/**
 * The functions worker ran as PID 1 with no init, so the SIGTERM a restart sends was ignored and
 * `docker restart` waited out its whole stop timeout on every self-host deploy.
 */
describe("self-host compose functions worker", () => {
  it("runs with an init, which passes the stop signal on", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""
    expect(block).toContain("functions-worker:")
    expect(block).toContain("\n    init: true")
  })

  // Kong 3.6 asked for SRV records first, which Docker's DNS never answers: each nginx worker's first
  // upstream lookup waited about 4 s, and the first realtime subscribe with it.
  it("has Kong skip SRV lookups, keeping the hosts file's A records", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("\n  kong:")).split(/\n  [a-z]/)[1] ?? ""
    expect(block).toContain('\n      KONG_DNS_ORDER: "LAST,A,CNAME"')
    expect(block).toContain('\n      - "host.docker.internal:host-gateway"')
  })

  // Round 6 N29: a Docker that killed it 3 s after SIGTERM cut off its drain of requests in flight.
  it("gives the worker a stop grace above its drain", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""
    expect(block).toContain("\n    stop_grace_period: 10s")
  })

  // The server drains for up to a minute on SIGTERM, a queue handler's batch included, and the batch
  // runs on this worker: Docker's 10 s default killed it mid-batch, and the messages ran again.
  it("gives the server a stop grace above its one minute drain", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("\n  server:\n") + 1).split(/\n  [a-z]/)[0] ?? ""
    expect(block).toContain("\n    stop_grace_period: 90s")
  })

  // `down` stops the server first through depends_on. An `up` that recreates the worker stops it first
  // unless the dependency says restart, which has compose stop the server and let it drain beforehand.
  it("has compose stop the server before it recreates the worker", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("\n  server:\n") + 1).split(/\n  [a-z]/)[0] ?? ""
    expect(block).toContain("\n      functions-worker:\n        condition: service_started\n        restart: true\n")
  })

  // Review r8 A1: the control plane writes the service-role list on every deploy; the worker reads it
  // on every call from the file compose names, the config's list in force until the first deploy.
  it("reads the service-role list from the file the control plane writes", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""
    expect(envValues(block, "SUPATYPE_SERVICE_ROLE_ROUTES_FILE")).toEqual(["/project/.supatype/service-role-routes"])
    expect(envValues(block, "SUPATYPE_SERVICE_ROLE_ROUTES")).toHaveLength(1)
  })

  // The worker answers 503 only for a hook the manifest names, reading the manifest the server reads.
  // The project is mounted read-only at /project, its .supatype among it.
  it("names the manifest the server reads to the worker, under the project mount", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""
    expect(envValues(block, "SUPATYPE_MANIFEST_PATH")).toEqual(["/project/.supatype/manifest.json"])
    expect(block).toMatch(/target: \/project\n\s+read_only: true/)
  })

  // Round 6b N29: the worker drained for its 4 s default, sized for dev, so a function with more
  // left was cut off at every restart though Docker allowed 10 s. Its drain is set under the grace.
  it("has the worker drain for 9 s, under its 10 s stop grace", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""
    expect(envValues(block, "SUPATYPE_FUNCTIONS_DRAIN_MS")).toEqual(['"9000"'])
  })

  // Review: `functions env set` wrote the control plane's file, and nothing told the worker of it, so
  // no value set ever reached a function. The worker is named the file the control plane writes.
  it("reads the function env the control plane writes", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const [controlPlaneRoot] = envValues(compose, "SUPATYPE_PROJECT_ROOT")
    expect(controlPlaneRoot).toBe("/project")
    expect(envValues(compose, "SUPATYPE_FUNCTION_ENV_FILE")).toEqual(["/project/.supatype/function-env.json"])
  })
})

/**
 * D-86: the auth server writes `.env.local` and `.env.<name>.local` into the functions directory
 * when a function secret is set, and the project is mounted read-only, so the write failed with
 * `read-only file system`. The functions directory gets its own writable bind on the server only.
 */
describe("self-host compose functions directory is writable for the server (D-86)", () => {
  const serverBlock = (compose: string): string =>
    compose.slice(compose.indexOf("\n  server:")).split(/\n  [a-z]/)[1] ?? ""
  const workerBlock = (compose: string): string =>
    compose.slice(compose.indexOf("  functions-worker:")).split(/\n  [a-z]/)[0] ?? ""

  function mountOf(block: string, target: string): string | undefined {
    const lines = block.split("\n")
    const at = lines.findIndex((l) => l.trim() === `target: ${target}`)
    return at < 0 ? undefined : lines.slice(at - 2, at + 3).join("\n")
  }

  it("binds the functions directory writable on the server", () => {
    const cwd = projectDir()
    const compose = readFileSync(writeSelfHostCompose(cwd, config).composePath, "utf8")
    const mount = mountOf(serverBlock(compose), "/project/functions")
    expect(mount).toBeDefined()
    expect(mount).toContain(normalized(join(cwd, "functions")))
    expect(mount).not.toContain("read_only")
  })

  it("follows functions.path", () => {
    const cwd = projectDir()
    const compose = readFileSync(
      writeSelfHostCompose(cwd, { ...config, functions: { path: "api/functions" } }).composePath,
      "utf8",
    )
    const mount = mountOf(serverBlock(compose), "/project/api/functions")
    expect(mount).toContain(normalized(join(cwd, "api", "functions")))
    expect(mount).not.toContain("read_only")
  })

  it("creates the host directory, so the bind cannot fail on a missing source", () => {
    const cwd = projectDir()
    writeSelfHostCompose(cwd, config)
    expect(existsSync(join(cwd, "functions"))).toBe(true)
  })

  it("leaves the worker with the project read-only and no functions bind", () => {
    const compose = readFileSync(writeSelfHostCompose(projectDir(), config).composePath, "utf8")
    const block = workerBlock(compose)
    expect(block).toMatch(/target: \/project\n\s+read_only: true/)
    expect(mountOf(block, "/project/functions")).toBeUndefined()
  })

  it("leaves a fresh empty functions directory without context files from a push", () => {
    const cwd = projectDir()
    writeSelfHostCompose(cwd, config)
    expect(refreshFunctionsContext(cwd, config)).toBeUndefined()
    expect(existsSync(join(cwd, "functions", "_shared"))).toBe(false)
  })
})
