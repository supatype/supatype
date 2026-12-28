/**
 * `.env` was truncated and rewritten in place, so anything reading it while `dev` or `push` wrote
 * could meet an empty or half-written file: the integration run lost its service-role key that way.
 * It is now replaced by a rename.
 */
import { chmodSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, lstatSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const rename = vi.hoisted(() => ({ failures: 0, calls: 0, from: [] as string[] }))
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>()
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      rename.calls += 1
      rename.from.push(from)
      if (rename.failures === 0) return real.renameSync(from, to)
      rename.failures -= 1
      throw Object.assign(new Error(`EPERM: rename '${from}' -> '${to}'`), { code: "EPERM" })
    },
  }
})

const { upsertEnvFile } = await import("../src/env-file.js")
const { missingSupatypeIgnores, SUPATYPE_GITIGNORE_BLOCK } = await import("../src/gitignore.js")
const { default: ignore } = await import("ignore")

let dir = ""
let env = ""
/** A second name for the `.env` a reader opened before the write: an in-place write changes it too. */
let reader = ""

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-env-atomic-"))
  env = join(dir, ".env")
  reader = join(dir, "reader")
  writeFileSync(env, "A=old\n")
  linkSync(env, reader)
  Object.assign(rename, { failures: 0, calls: 0, from: [] })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("writing .env", () => {
  it("replaces the file, so a reader of the old one never sees it half written", () => {
    upsertEnvFile(dir, { A: "new" })
    expect(readFileSync(env, "utf8")).toBe("A=new\n")
    expect(readFileSync(reader, "utf8")).toBe("A=old\n")
  })

  it("tries the rename again when Windows says the file is held open", () => {
    rename.failures = 2
    upsertEnvFile(dir, { A: "new" })
    expect(rename.calls).toBe(3)
    expect(readFileSync(env, "utf8")).toBe("A=new\n")
    expect(readFileSync(reader, "utf8")).toBe("A=old\n")
  })

  it("writes in place when it stays held open, leaving no temporary file", () => {
    rename.failures = Number.POSITIVE_INFINITY
    upsertEnvFile(dir, { A: "new" })
    expect(rename.calls).toBeGreaterThan(1)
    expect(readFileSync(env, "utf8")).toBe("A=new\n")
    expect(readdirSync(dir).filter((name) => name.endsWith(".local"))).toEqual([])
  })

  it("names its temporary file so the project's .gitignore already covers it", () => {
    upsertEnvFile(dir, { A: "new" })
    // The name alone: the file is written beside the real path, which on macOS is under /private.
    const temporary = basename(rename.from[0] ?? "")
    expect(temporary).toMatch(/^\.env\./)
    expect(ignore().add(SUPATYPE_GITIGNORE_BLOCK).ignores(temporary)).toBe(true)
    expect(missingSupatypeIgnores(SUPATYPE_GITIGNORE_BLOCK)).toEqual([])
  })

  it.skipIf(process.platform === "win32")("keeps the file's mode", () => {
    chmodSync(env, 0o640)
    upsertEnvFile(dir, { A: "new" })
    expect(statSync(env).mode & 0o777).toBe(0o640)
  })

  it.skipIf(process.platform === "win32")("writes through a symlinked .env rather than replacing the link", () => {
    const shared = join(dir, "shared.env")
    writeFileSync(shared, "A=old\n")
    rmSync(env)
    symlinkSync(shared, env)
    upsertEnvFile(dir, { A: "new" })
    expect(lstatSync(env).isSymbolicLink()).toBe(true)
    expect(readFileSync(shared, "utf8")).toBe("A=new\n")
  })
})
