import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const REPO_ROOT = join(import.meta.dirname, "../../..")
let root = ""

const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text, "utf8")
}

const coverage = (flag: string) =>
  spawnSync(process.execPath, [join(REPO_ROOT, "scripts/check-example-coverage.mjs"), flag], {
    encoding: "utf8",
    env: { ...process.env, COVERAGE_ROOT: root },
  })

const ledger = (): string => readFileSync(join(root, "examples/COVERAGE.md"), "utf8")

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "example-coverage-"))
  write("packages/client/src/index.ts", "export function createClient() {}\n")
  write("examples/one/main.ts", 'import { createClient } from "@supatype/client"\n')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("check-example-coverage.mjs --check", () => {
  it("passes a current ledger, in either line ending", () => {
    expect(coverage("--write").status).toBe(0)
    expect(coverage("--check").status).toBe(0)
    write("examples/COVERAGE.md", ledger().replaceAll("\n", "\r\n"))
    expect(coverage("--check").status).toBe(0)
  })

  it("fails once a package gains an export, and leaves the ledger alone", () => {
    coverage("--write")
    const before = ledger()
    write("packages/client/src/index.ts", "export function createClient() {}\nexport function extra() {}\n")
    const result = coverage("--check")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("pnpm coverage:examples")
    expect(ledger()).toBe(before)
  })

  it("is part of the root typecheck", () => {
    const manifest = readFileSync(join(REPO_ROOT, "package.json"), "utf8")
    expect(manifest).toMatch(/"typecheck": "[^"]*check-example-coverage\.mjs --check/)
  })
})
