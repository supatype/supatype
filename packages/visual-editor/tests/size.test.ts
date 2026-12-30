import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { afterAll, describe, expect, it } from "vitest"

/** The budget for the standalone script, which every page that edits visually loads: 12 KB, plus browsing and saved records. */
const BUDGET_BYTES = 15 * 1024

/** A full build runs three bundles, and the suite runs beside other heavy tests. */
const BUILD_TIMEOUT_MS = 60_000

const out = mkdtempSync(join(tmpdir(), "bridge-"))
afterAll(() => rmSync(out, { recursive: true, force: true }))

describe("bridge.js", () => {
  it("is built from the real build script, and stays under 15 KB gzipped", () => {
    execFileSync(process.execPath, ["scripts/build.mjs"], { env: { ...process.env, BRIDGE_OUT_DIR: out }, stdio: "pipe" })
    const gzipped = gzipSync(readFileSync(join(out, "bridge.js"))).length
    expect(gzipped).toBeLessThan(BUDGET_BYTES)
  }, BUILD_TIMEOUT_MS)

  it("has no runtime import: the protocol is bundled in", () => {
    const source = readFileSync(join(out, "bridge.js"), "utf8")
    expect(source).not.toMatch(/\bimport\s*[{"'*]|\bimport\s+[\w$]+\s*(,|from)|\brequire\(/)
  })
})

/** The budget for the script every page of the app builder's preview loads, so that a part of it can be pointed at. */
const PICK_BUDGET_BYTES = 7 * 1024

describe("pick.js", () => {
  it("is built by the same build, and stays under 7 KB gzipped with no runtime import", () => {
    const source = readFileSync(join(out, "pick.js"), "utf8")
    expect(gzipSync(source).length).toBeLessThan(PICK_BUDGET_BYTES)
    expect(source).not.toMatch(/\bimport\s*[{"'*]|\bimport\s+[\w$]+\s*(,|from)|\brequire\(/)
  })
})
