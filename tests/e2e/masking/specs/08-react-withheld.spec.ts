import { spawnSync } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "@playwright/test"
import { seed, storedEmployee, world } from "../lib/world.js"
import { stack } from "../lib/stack.js"

/**
 * The ready-made React table and form against this stack: a padlock for a value a field rule
 * withholds for everyone (`salary`), one for a rule that reads the row (`ssn`), and nothing where
 * nothing is withheld (`name`, `grade`, and a table with no restricted column). The checks are
 * packages/react/tests/live/withheld.live.tsx, run by vitest with the three people's tokens; this
 * spec then looks in the database to see that the form's save left the hidden columns alone.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..")
const RENAMED = "renamed-by-the-form"

test.beforeAll(() => seed())

test("the table and form show withheld values as padlocks, and a save leaves them alone", () => {
  test.setTimeout(300_000)
  const w = world()
  const live = JSON.stringify({
    baseUrl: stack().baseUrl,
    anonKey: stack().anonKey,
    tokens: { a: w.a.token, b: w.b.token, admin: w.admin.token },
    ids: { a: w.a.id, b: w.b.id, admin: w.admin.id },
    renamed: RENAMED,
  })
  const run = spawnSync(
    "pnpm",
    ["--filter", "@supatype/react", "exec", "vitest", "run", "--config", "vitest.live.config.ts"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 240_000,
      maxBuffer: 16 * 1024 * 1024,
      shell: process.platform === "win32",
      env: { ...process.env, SUPATYPE_WITHHELD_STACK: live, NO_COLOR: "1", FORCE_COLOR: "0" },
    },
  )
  const output = `${run.stdout}${run.stderr}`
  expect(run.status, output).toBe(0)
  // A run that found no test would exit 0 too, which is not a pass.
  expect(output).toMatch(/Tests\s+\d+ passed/)
  expect(storedEmployee("a"), "the form's save changed the name and nothing it could not read").toEqual({
    name: RENAMED, salary: "120000", ssn: "SSN-A-111",
  })
})
