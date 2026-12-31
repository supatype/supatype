/**
 * A source that asks for a locked install (Cloud's app builder sources) is installed from its lockfile
 * with no package's scripts, from the public registry. Every other build runs its package manager's own install.
 */
import { EventEmitter } from "node:events"
import { afterEach, describe, expect, it, vi } from "vitest"

const spawn = vi.fn((_command: string, _args: string[], _options: { env: NodeJS.ProcessEnv }) => {
  const child = Object.assign(new EventEmitter(), { stdout: null, stderr: null, spawnfile: _command })
  queueMicrotask(() => child.emit("close", 0))
  return child
})
vi.mock("node:child_process", () => ({ spawn }))

const { runInstall } = await import("../src/process.js")
const { parseManifest } = await import("../src/manifest.js")

afterEach(() => spawn.mockClear())

const install = (locked: boolean, packageManager: string) =>
  runInstall({ packageManager, appDir: "/app", env: { NODE_ENV: "production" }, secrets: [], locked })

describe("the install of a build", () => {
  it("is npm ci with no scripts when locked, whatever package manager was asked for", async () => {
    await install(true, "pnpm")
    const [command, args, options] = spawn.mock.calls[0] ?? []
    expect(command).toBe("npm")
    expect(args).toEqual(["ci", "--ignore-scripts", "--include=dev", "--no-audit", "--no-fund"])
    expect(options?.env).toMatchObject({ npm_config_registry: "https://registry.npmjs.org/", npm_config_ignore_scripts: "true" })
  })

  it("is the package manager's own install otherwise, run as development", async () => {
    await install(false, "pnpm")
    const [command, args, options] = spawn.mock.calls[0] ?? []
    expect(command).toBe("pnpm")
    expect(args).toEqual(["install"])
    expect(options?.env).toEqual({ NODE_ENV: "development" })
  })
})

describe("the manifest", () => {
  it("asks for a locked install", () => {
    expect(parseManifest({ install: "locked" }).install).toBe("locked")
    expect(parseManifest({}).install).toBeUndefined()
  })

  it("refuses a kind of install it does not know, rather than installing as usual", () => {
    expect(() => parseManifest({ install: "frozen" })).toThrow("install")
  })
})
