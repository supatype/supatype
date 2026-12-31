import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const spawned = vi.hoisted((): { bin: string; args: string[] }[] => [])

vi.mock("../src/process-manager.js", () => ({
  readPid: (): null => null,
  ProcessManager: class {
    constructor(bin: string, args: string[]) {
      spawned.push({ bin, args })
    }
  },
}))

const { startStudioViteDevServer } = await import("../src/studio-dev-server.js")

let root = ""
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "supatype-studio-host-"))
  mkdirSync(join(root, "node_modules", "vite", "bin"), { recursive: true })
  writeFileSync(join(root, "node_modules", "vite", "bin", "vite.js"), "")
  spawned.length = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("the Studio override dev server", () => {
  it("listens on loopback only", () => {
    startStudioViteDevServer({
      cwd: root,
      studioOverride: ".",
      pidDir: root,
      anonKey: "anon",
      proxyTarget: "http://localhost:1",
      viteSupatypeUrl: "http://localhost:2",
    })
    const args = spawned[0]?.args ?? []
    expect(args.slice(-2)).toEqual(["--host", "127.0.0.1"])
  })
})
