import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { ExtractedQueueAst } from "@supatype/schema-extract/schema-ast-v2"
import { validateQueueHandlers } from "../src/queue-handlers.js"

/** A queue's `handler.function` must be an edge function, as a timed job's must. */

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function projectWithFunctions(): { cwd: string; functions: string } {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-queue-handlers-"))
  dirs.push(cwd)
  const functions = join(cwd, "functions")
  mkdirSync(join(functions, "in-a-folder"), { recursive: true })
  writeFileSync(join(functions, "in-a-folder", "index.ts"), "export default () => new Response()\n", "utf8")
  writeFileSync(join(functions, "flat.ts"), "export default () => new Response()\n", "utf8")
  return { cwd, functions }
}

const queue = (name: string, target?: string): ExtractedQueueAst => ({
  name,
  message: [],
  access: {},
  ...(target !== undefined && { handler: { function: target } }),
})

describe("validateQueueHandlers", () => {
  it("accepts a function in either layout, and a queue with no handler", () => {
    const { cwd, functions } = projectWithFunctions()
    const queues = [queue("a", "in-a-folder"), queue("b", "flat"), queue("c")]
    expect(validateQueueHandlers(queues, [functions], cwd)).toEqual([])
  })

  it("names each queue whose function is missing, and where it was looked for", () => {
    const { cwd, functions } = projectWithFunctions()
    expect(validateQueueHandlers([queue("mail", "nope")], [functions], cwd)).toEqual([
      '  Queue "mail" handler.function → "nope" (no functions/nope/index.ts or functions/nope.ts): add it, then run `supatype functions deploy nope`',
    ])
  })

  it("has nothing to say of a schema with no queues", () => {
    const { cwd, functions } = projectWithFunctions()
    expect(validateQueueHandlers(undefined, [functions], cwd)).toEqual([])
  })
})
