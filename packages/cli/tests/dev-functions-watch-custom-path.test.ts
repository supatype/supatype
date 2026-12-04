import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { watchFunctionSources, workerSourceDirs, type WatchFn } from "../src/dev-functions-watch.js"
import { projectConfig } from "./support/project-config.js"

/**
 * The compose stack serves functions from `functions.path`, but dev's watch looked only at folders
 * named functions/ and hooks/. A project keeping its functions in edge/ saw no restart on a save, so
 * the worker kept the old code, and a new app MCP tool module was never loaded.
 */
type Listener = (event: string, filename: string | null) => void

let project: string
let listeners: Map<string, Listener>

const fakeWatch: WatchFn = (dir, _options, listener) => {
  listeners.set(dir, listener)
  return { close: () => listeners.delete(dir) }
}

beforeEach(() => {
  vi.useFakeTimers()
  project = mkdtempSync(join(tmpdir(), "functions-watch-path-"))
  mkdirSync(join(project, "edge", "hello"), { recursive: true })
  listeners = new Map()
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(project, { recursive: true, force: true })
})

describe("dev's functions watch, for a project with functions.path set", () => {
  it("watches the folder functions.path names, and the hooks folder", () => {
    const config = projectConfig({ project: { name: "acme" }, functions: { path: "edge" } })
    expect(workerSourceDirs(config, project)).toEqual([join(project, "edge"), join(project, "hooks")])
  })

  it("restarts the worker when a source in that folder is saved", () => {
    const restart = vi.fn()
    watchFunctionSources(project, restart, fakeWatch, [join(project, "edge"), join(project, "hooks")])
    listeners.get(join(project, "edge"))?.("change", join("_supatype", "mcp-tools.ts"))
    vi.advanceTimersByTime(500)
    expect(restart).toHaveBeenCalledTimes(1)
  })

  it("starts watching that folder when it appears after dev started", () => {
    rmSync(join(project, "edge"), { recursive: true, force: true })
    const restart = vi.fn()
    watchFunctionSources(project, restart, fakeWatch, [join(project, "edge"), join(project, "hooks")])
    mkdirSync(join(project, "edge"))
    listeners.get(project)?.("rename", "edge")
    vi.advanceTimersByTime(500)
    expect(restart).toHaveBeenCalledTimes(1)
    expect(listeners.has(join(project, "edge"))).toBe(true)
  })
})
