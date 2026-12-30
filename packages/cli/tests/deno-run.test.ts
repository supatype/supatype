import { expect, it } from "vitest"
import { runDeno } from "../src/deno-run.js"

it("says why Deno could not be started", () => {
  const run = runDeno("no-such-deno-program", ["--version"], {})
  expect(run.status).toBeNull()
  expect(run.stderr).toContain("no-such-deno-program")
})
