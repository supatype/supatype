import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A first admin that could not be made was printed as an error, or not mentioned at all, and the
 * command went on to exit 0. As Nic decided it: the failure reaches the caller, `supatype push` ends
 * non-zero on it (push-first-admin-failure.test.ts), and `supatype dev` warns and keeps running.
 */

const said = vi.hoisted(() => ({ warnings: [] as string[], lines: [] as string[] }))

vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => false }))
vi.mock("../src/ui/messages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/messages.js")>()),
  info: () => undefined,
  error: () => undefined,
  warn: (message: string) => void said.warnings.push(message),
  plain: (message = "") => void said.lines.push(message),
}))

/** A database with an auth schema and no admin, that refuses the insert making one. */
async function refusingInsert(sql: string): Promise<{ rows: Array<Record<string, unknown>> }> {
  if (/^\s*INSERT/i.test(sql)) throw new Error("permission denied for table users")
  if (sql.includes("table_name = 'users'")) return { rows: [{ exists: true }] }
  if (sql.includes("COUNT(*)")) return { rows: [{ count: 0 }] }
  if (sql.includes("SELECT id FROM auth.users")) return { rows: [] }
  return { rows: [{ exists: false }] }
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-first-admin-fail-"))
  writeFileSync(join(dir, ".env"), "JWT_SECRET=x\n")
  said.warnings = []
  said.lines = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("a first admin that cannot be made", () => {
  it("rejects, naming the admin and the database's reason", async () => {
    const { ensureFirstAdminWithQuery } = await import("../src/commands/admin.js")
    const made = ensureFirstAdminWithQuery(refusingInsert, { cwd: dir, email: "admin@example.com", password: "a-long-password-1" })
    await expect(made).rejects.toThrow('could not create "admin@example.com": permission denied for table users')
  })

  it("is a warning in dev, with the command that makes one by hand", async () => {
    const { ensureFirstAdminOrWarn } = await import("../src/commands/admin.js")
    await ensureFirstAdminOrWarn(() => Promise.reject(new Error("permission denied for table users")))
    expect(said.warnings).toEqual([expect.stringContaining("permission denied for table users")])
    expect(said.lines.join("\n")).toContain("supatype admin create-user")
  })

  it("says nothing in dev when the admin is made", async () => {
    const { ensureFirstAdminOrWarn } = await import("../src/commands/admin.js")
    await ensureFirstAdminOrWarn(() => Promise.resolve())
    expect(said.warnings).toEqual([])
  })
})
