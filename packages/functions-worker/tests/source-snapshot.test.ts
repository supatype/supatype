/**
 * Function sources are read once when the worker starts, so every copy in the pod runs the same
 * code even if the mounted files change while the worker is still running. A later deploy starts a
 * new worker, and that worker reads the new files.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, startWorker } from "./worker-harness.ts"
import { answer, isolateEnv } from "./isolate-helpers.ts"

const ENV = isolateEnv({
  SUPATYPE_FUNCTION_CPU_SOFT_MS: "60000",
  SUPATYPE_FUNCTION_CPU_HARD_MS: "60000",
  SUPATYPE_FUNCTIONS_WORKER_CORES: "2",
  SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB: "768",
})

const BURN = "{ const end = performance.now() + 100; while (performance.now() < end) { /* work */ } }"

/** A function whose source names its version and the id of the copy that answered. */
function versioned(version: string): string {
  return `const id = crypto.randomUUID()\nconst version = ${JSON.stringify(version)}\n` +
    `export default () => { ${BURN}; return new Response(version + ":" + id) }\n`
}

/** Keeps six calls going until two copies have answered or a copy answers a changed version. */
async function answersUntilSecondCopy(origin: string): Promise<string[]> {
  const answers: string[] = []
  const deadline = performance.now() + 20_000
  while (
    performance.now() < deadline &&
    new Set(answers.map((text) => text.split(":")[1])).size < 2 &&
    !answers.some((text) => !text.startsWith("old:"))
  ) {
    await Promise.all(Array.from({ length: 6 }, async () => {
      answers.push((await answer(origin, "fn", 10_000)).text)
    }))
  }
  return answers
}

function expectEveryCopyOnOld(answers: readonly string[]): void {
  const changed = answers.filter((text) => !text.startsWith("old:"))
  expectEqual(changed.length, 0, `answers from changed code (${changed.slice(0, 3).join(", ")})`)
  const copies = new Set(answers.map((text) => text.split(":")[1]))
  expectEqual(copies.size >= 2, true, "copies that answered")
}

Deno.test("a copy started after the entrypoint changed still runs the worker's snapshot", async () => {
  const worker = await startWorker({ fn: versioned("old") }, ENV)
  try {
    const first = await answer(worker.origin, "fn")
    expectEqual(first.text.startsWith("old:"), true, "the first call")
    await Deno.writeTextFile(`${worker.root}/fn/index.ts`, versioned("new"))
    expectEveryCopyOnOld(await answersUntilSecondCopy(worker.origin))
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a copy started after an imported module changed still runs the worker's snapshot", async () => {
  const entry = `import { version } from "../_shared/version.ts"\nconst id = crypto.randomUUID()\n` +
    `export default () => { ${BURN}; return new Response(version + ":" + id) }\n`
  const worker = await startWorker(
    { "fn/index.ts": entry, "_shared/version.ts": 'export const version = "old"\n' },
    ENV,
  )
  try {
    const first = await answer(worker.origin, "fn")
    expectEqual(first.text.startsWith("old:"), true, "the first call")
    await Deno.writeTextFile(`${worker.root}/_shared/version.ts`, 'export const version = "new"\n')
    expectEveryCopyOnOld(await answersUntilSecondCopy(worker.origin))
  } finally {
    await worker.stop("SIGKILL")
  }
})
