import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { afterAll, describe, expect, it } from "vitest"

/** The budget the plan sets for the standalone script: every page that edits visually loads it. */
const BUDGET_BYTES = 12 * 1024

const out = mkdtempSync(join(tmpdir(), "bridge-"))
afterAll(() => rmSync(out, { recursive: true, force: true }))

describe("bridge.js", () => {
  it("is built from the real build script, and stays under 12 KB gzipped", () => {
    execFileSync(process.execPath, ["scripts/build.mjs"], { env: { ...process.env, BRIDGE_OUT_DIR: out }, stdio: "pipe" })
    const gzipped = gzipSync(readFileSync(join(out, "bridge.js"))).length
    expect(gzipped).toBeLessThan(BUDGET_BYTES)
  })

  it("has no runtime import: the protocol is bundled in", () => {
    const source = readFileSync(join(out, "bridge.js"), "utf8")
    expect(source).not.toMatch(/\bimport\s*[({"']|\brequire\(/)
  })
})
