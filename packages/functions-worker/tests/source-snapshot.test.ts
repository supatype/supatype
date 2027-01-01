/**
 * Function sources are read once when the worker starts, so every copy in the pod runs the same
 * code even if the mounted files change while the worker is still running. A later deploy starts a
 * new worker, and that worker reads the new files.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { expectEqual, platformFetch, startWorker } from "./worker-harness.ts"
import { answer, isolateEnv, pause } from "./isolate-helpers.ts"
import { captureFunctionSources } from "../source-snapshot.ts"

const ENV = isolateEnv({
  SUPATYPE_FUNCTION_CPU_SOFT_MS: "60000",
  SUPATYPE_FUNCTION_CPU_HARD_MS: "60000",
  SUPATYPE_FUNCTIONS_WORKER_CORES: "2",
  SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB: "768",
  // The refusals asserted here are read from the answer, as local development gives them.
  SUPATYPE_FUNCTIONS_ERROR_DETAILS: "true",
})

const BURN = "{ const end = performance.now() + 100; while (performance.now() < end) { /* work */ } }"
const HELLO = 'export default () => new Response("hello ok")\n'

interface Reply {
  status: number
  text: string
}

/** A function whose source names its version and the id of the copy that answered. */
function versioned(version: string): string {
  return `const id = crypto.randomUUID()\nconst version = ${JSON.stringify(version)}\n` +
    `export default () => { ${BURN}; return new Response(version + ":" + id) }\n`
}

/** Keeps six calls going until two copies have answered or a copy answers a changed version. */
async function repliesUntilSecondCopy(call: () => Promise<Reply>): Promise<Reply[]> {
  const replies: Reply[] = []
  const deadline = performance.now() + 20_000
  while (
    performance.now() < deadline &&
    new Set(replies.map((reply) => reply.text.split(":")[1])).size < 2 &&
    !replies.some((reply) => !reply.text.startsWith("old:"))
  ) {
    await Promise.all(Array.from({ length: 6 }, async () => {
      replies.push(await call())
    }))
  }
  return replies
}

/** Keeps six calls going against `target` on the worker until two copies have answered or a changed version does. */
function answersUntilSecondCopy(origin: string, target = "fn"): Promise<Reply[]> {
  return repliesUntilSecondCopy(() => answer(origin, target, 10_000))
}

/** One signed hook call. */
async function hookAnswer(origin: string, hook: string): Promise<Reply> {
  const res = await platformFetch(`${origin}/hooks/${hook}`, { signal: AbortSignal.timeout(10_000) })
  return { status: res.status, text: await res.text() }
}

/** Keeps six signed hook calls going until two copies have answered or a changed version does. */
function hookRepliesUntilSecondCopy(origin: string, hook: string): Promise<Reply[]> {
  return repliesUntilSecondCopy(() => hookAnswer(origin, hook))
}

function expectEveryCopyOnOld(answers: readonly Reply[]): void {
  const changed = answers.filter((reply) => !reply.text.startsWith("old:"))
  expectEqual(changed.length, 0, `answers from changed code (${changed.slice(0, 3).map((r) => r.text).join(", ")})`)
  const copies = new Set(answers.map((reply) => reply.text.split(":")[1]))
  expectEqual(copies.size >= 2, true, "copies that answered")
}

/** Asserts a fresh copy refuses the changed file and never runs the new version. */
async function expectChangedSourceRefused(origin: string, kind: string): Promise<void> {
  const deadline = performance.now() + 8000
  while (performance.now() < deadline) {
    const reply = await answer(origin, "fn")
    expectEqual(reply.text.startsWith("new:"), false, `${kind}: answers from changed code (${reply.text})`)
    if (reply.status === 500) {
      expectEqual(reply.text.includes("snapshot"), true, `${kind}: refusal ${reply.text}`)
      return
    }
    await pause(100)
  }
  throw new Error(`${kind}: no fresh copy refused the changed file`)
}

/** A symlink; on Windows a relative target must use backslashes or the link is unreadable. */
function link(target: string, path: string, options: { type: "dir" | "file" }): Promise<void> {
  const native = Deno.build.os === "windows" ? target.replaceAll("/", "\\") : target
  return Deno.symlink(native, path, options)
}

function viewSource(version: string): string {
  return `import * as React from "./reactish.ts"\nconst version = ${JSON.stringify(version)}\n` +
    "export const label = version\n" +
    "export const view = () => <span>{version}</span>\n"
}

const REACTISH = "export const createElement = (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children })\n"

for (const ext of ["tsx", "jsx"] as const) {
  Deno.test(`a copy started after an imported .${ext} module changed refuses the new code`, async () => {
    const entry = `import { label } from "../_shared/view.${ext}"\nconst id = crypto.randomUUID()\n` +
      "export default () => {\n" +
      `  ${BURN}\n` +
      "  return new Response(label + \":\" + id)\n" +
      "}\n"
    const worker = await startWorker(
      { "fn/index.ts": entry, "_shared/reactish.ts": REACTISH, [`_shared/view.${ext}`]: viewSource("old") },
      { ...ENV, SUPATYPE_FUNCTION_CPU_SOFT_MS: "1" },
    )
    try {
      const first = await answer(worker.origin, "fn")
      expectEqual(first.status, 200, "first status")
      expectEqual(first.text.startsWith("old:"), true, `the first call: ${first.text}`)
      await Deno.writeTextFile(`${worker.root}/_shared/view.${ext}`, viewSource("new"))
      await expectChangedSourceRefused(worker.origin, `.${ext}`)
    } finally {
      await worker.stop("SIGKILL")
    }
  })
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

Deno.test("CommonJS .cjs and .cts modules keep CommonJS semantics and snapshot their code", async () => {
  const entry = `import cjs from "../_shared/cjs.cjs"\nimport cts from "../_shared/cts.cts"\n` +
    "const id = crypto.randomUUID()\n" +
    `export default () => { ${BURN}; return new Response("old:" + id + ":" + cjs.version + "+" + cts.version) }\n`
  const cjs = (version: string): string => `module.exports = { version: ${JSON.stringify(version)} }\n`
  const cts = (version: string): string =>
    `const version: string = ${JSON.stringify(version)}\nmodule.exports = { version }\n`
  const worker = await startWorker(
    {
      "fn/index.ts": entry,
      "_shared/cjs.cjs": cjs("old-cjs"),
      "_shared/cts.cts": cts("old-cts"),
    },
    ENV,
  )
  try {
    const first = await answer(worker.origin, "fn")
    expectEqual(first.status, 200, "first status")
    expectEqual(first.text.includes(":old-cjs+old-cts"), true, `the first call: ${first.text}`)
    await Deno.writeTextFile(`${worker.root}/_shared/cjs.cjs`, cjs("new-cjs"))
    await Deno.writeTextFile(`${worker.root}/_shared/cts.cts`, cts("new-cts"))
    const replies = await answersUntilSecondCopy(worker.origin)
    expectEqual(replies.some((reply) => reply.text.includes("new-")), false, "ran changed CommonJS code")
    expectEveryCopyOnOld(replies)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a hook copy started after the hook source changed still runs the worker's snapshot", async () => {
  const hooksRoot = await Deno.makeTempDir({ prefix: "snapshot-hooks-" })
  await Deno.mkdir(`${hooksRoot}/check`)
  await Deno.writeTextFile(`${hooksRoot}/check/index.ts`, versioned("old"))
  const worker = await startWorker({ hello: HELLO }, { ...ENV, SUPATYPE_HOOKS_ROOT: hooksRoot })
  try {
    const first = await hookAnswer(worker.origin, "check")
    expectEqual(first.status, 200, "first hook status")
    expectEqual(first.text.startsWith("old:"), true, `the first hook call: ${first.text}`)
    await Deno.writeTextFile(`${hooksRoot}/check/index.ts`, versioned("new"))
    expectEveryCopyOnOld(await hookRepliesUntilSecondCopy(worker.origin, "check"))
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(hooksRoot, { recursive: true })
  }
})

Deno.test("a dynamic import of a module changed after worker start still runs the snapshot", async () => {
  const entry = "const id = crypto.randomUUID()\n" +
    "export default async () => {\n" +
    `  ${BURN}\n` +
    '  const { version } = await import("../_shared/dynamic.ts")\n' +
    "  return new Response(version + \":\" + id)\n" +
    "}\n"
  const worker = await startWorker(
    { "fn/index.ts": entry, "_shared/dynamic.ts": 'export const version = "old"\n' },
    ENV,
  )
  try {
    const first = await answer(worker.origin, "fn")
    expectEqual(first.status, 200, "first status")
    expectEqual(first.text.startsWith("old:"), true, `the first call: ${first.text}`)
    await Deno.writeTextFile(`${worker.root}/_shared/dynamic.ts`, 'export const version = "new"\n')
    expectEveryCopyOnOld(await answersUntilSecondCopy(worker.origin))
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a source that failed to parse at worker start is refused, not loaded changed from disk", async () => {
  const entry = `import { value } from "../_shared/broken.ts"\nconst id = crypto.randomUUID()\n` +
    "export default () => new Response(value + \":\" + id)\n"
  const worker = await startWorker(
    { "fn/index.ts": entry, "_shared/broken.ts": "export const value: = 1\n" },
    ENV,
  )
  try {
    await Deno.writeTextFile(`${worker.root}/_shared/broken.ts`, 'export const value = "new"\n')
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 500, "status")
    expectEqual(call.text.includes("new"), false, `answer ran changed code: ${call.text}`)
    expectEqual(/snapshot/i.test(call.text), true, `refusal: ${call.text}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("an uncaptured module under the root is refused, not loaded from disk after it appears", async () => {
  const entry = "export default async () => {\n" +
    '  const { value } = await import("../_shared/added.ts")\n' +
    "  return new Response(value)\n" +
    "}\n"
  const worker = await startWorker({ "fn/index.ts": entry }, ENV)
  try {
    await Deno.mkdir(`${worker.root}/_shared`, { recursive: true })
    await Deno.writeTextFile(`${worker.root}/_shared/added.ts`, 'export const value = "new"\n')
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 500, "status")
    expectEqual(call.text.includes("new"), false, `answer ran changed code: ${call.text}`)
    expectEqual(/snapshot/i.test(call.text), true, `refusal: ${call.text}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("an import denied by read permission keeps its read denial under the snapshot", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-denied-" })
  await Deno.mkdir(`${root}/fn`)
  await Deno.mkdir(`${root}/secret`)
  await Deno.writeTextFile(`${root}/secret/notes.env`, "TOKEN=hunter2\n")
  const entry = "export default async () => {\n" +
    "  try {\n" +
    '    await import("../secret/notes.env")\n' +
    '    return new Response("loaded")\n' +
    "  } catch (err) {\n" +
    "    return new Response(err instanceof Error ? err.message : String(err))\n" +
    "  }\n" +
    "}\n"
  await Deno.writeTextFile(`${root}/fn/index.ts`, entry)
  const worker = await startWorker({}, ENV, [`--deny-read=${root}/secret`], { root, launcher: false })
  try {
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 200, "status")
    expectEqual(call.text.includes("Requires read access"), true, `answer: ${call.text}`)
    expectEqual(call.text.includes("was not captured"), false, `answer: ${call.text}`)
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test("a missing import reports module not found, not an uncaptured snapshot", async () => {
  const entry = 'import "../_shared/absent.ts"\nexport default () => new Response("unreachable")\n'
  const worker = await startWorker({ "fn/index.ts": entry }, ENV)
  try {
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 500, "status")
    expectEqual(call.text.includes("Module not found"), true, `answer: ${call.text}`)
    expectEqual(/snapshot/i.test(call.text), false, `answer: ${call.text}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})

Deno.test("a module unreadable at worker start is refused, not loaded from disk once readable", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-unreadable-" })
  await Deno.mkdir(`${root}/fn`)
  await Deno.mkdir(`${root}/_shared`)
  await Deno.writeTextFile(
    `${root}/fn/index.ts`,
    'import { value } from "../_shared/later.ts"\nexport default () => new Response(value)\n',
  )
  await link("./target.ts", `${root}/_shared/later.ts`, { type: "file" })
  const worker = await startWorker({}, ENV, [], { root })
  try {
    await Deno.writeTextFile(`${root}/_shared/target.ts`, 'export const value = "new"\n')
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 500, "status")
    expectEqual(call.text.includes("new"), false, `answer ran changed code: ${call.text}`)
    expectEqual(/snapshot/i.test(call.text), true, `refusal: ${call.text}`)
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test("a fresh worker on the same files loads the new code", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-fresh-" })
  await Deno.mkdir(`${root}/fn`)
  try {
    await Deno.writeTextFile(`${root}/fn/index.ts`, versioned("old"))
    const firstWorker = await startWorker({}, ENV, [], { root })
    try {
      const first = await answer(firstWorker.origin, "fn")
      expectEqual(first.text.startsWith("old:"), true, "the old worker")
    } finally {
      await firstWorker.stop("SIGKILL")
    }
    await Deno.writeTextFile(`${root}/fn/index.ts`, versioned("new"))
    const secondWorker = await startWorker({}, ENV, [], { root })
    try {
      const second = await answer(secondWorker.origin, "fn")
      expectEqual(second.text.startsWith("new:"), true, "the new worker")
    } finally {
      await secondWorker.stop("SIGKILL")
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test("imports outside the functions root keep working", async () => {
  const project = await Deno.makeTempDir({ prefix: "snapshot-project-" })
  const root = `${project}/functions`
  await Deno.mkdir(`${root}/fn`, { recursive: true })
  await Deno.mkdir(`${project}/lib`)
  await Deno.writeTextFile(`${project}/lib/x.ts`, 'export const value = "outside"\n')
  await Deno.writeTextFile(`${project}/lib/y.ts`, 'export const dynamic = "outside-dynamic"\n')
  await Deno.writeTextFile(
    `${root}/fn/index.ts`,
    'import { value } from "../../lib/x.ts"\n' +
      "export default async () => {\n" +
      '  const { dynamic } = await import("../../lib/y.ts")\n' +
      "  return new Response(value + \"+\" + dynamic)\n" +
      "}\n",
  )
  const worker = await startWorker({}, ENV, [], { root })
  try {
    const call = await answer(worker.origin, "fn")
    expectEqual(call.status, 200, "status")
    expectEqual(call.text, "outside+outside-dynamic", "both imports")
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(project, { recursive: true })
  }
})

Deno.test("captureFunctionSources refuses a snapshot over its byte or file limit", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-cap-" })
  try {
    await Deno.writeTextFile(`${root}/a.ts`, "export const a = 1\n".repeat(20))
    await Deno.writeTextFile(`${root}/b.ts`, "export const b = 2\n")
    const overBytes = captureError([root], { maxBytes: 50 })
    expectEqual(overBytes.includes("exceeds 50 bytes"), true, `byte limit error: ${overBytes}`)
    const overFiles = captureError([root], { maxFiles: 1 })
    expectEqual(overFiles.includes("more than 1 file"), true, `file limit error: ${overFiles}`)
    const snapshot = captureFunctionSources([root])
    expectEqual(snapshot.files, 2, "captured files")
    expectEqual(snapshot.sources[`${root.replaceAll("\\", "/")}/a.ts`]?.includes("export const a = 1"), true, "captured source")
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

function captureError(roots: readonly string[], options: { maxBytes?: number; maxFiles?: number }): string {
  try {
    captureFunctionSources(roots, options)
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  throw new Error("captureFunctionSources did not throw")
}

Deno.test("captureFunctionSources bounds the failures it records", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-failures-" })
  try {
    for (let i = 0; i < 300; i++) await Deno.writeTextFile(`${root}/asset-${i}.png`, "x")
    const snapshot = captureFunctionSources([root])
    const recorded = Object.keys(snapshot.failures).length
    expectEqual(recorded, 256, "recorded failures")
    expectEqual(snapshot.files, 0, "captured files")
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

Deno.test("a ConfigMap symlink mount serves the snapshot after the real file changes", async () => {
  const root = await Deno.makeTempDir({ prefix: "snapshot-configmap-" })
  const real = `${root}/..2026_11_13`
  await Deno.mkdir(`${real}/fn`, { recursive: true })
  await Deno.writeTextFile(`${real}/fn/index.ts`, versioned("old"))
  await link("..2026_11_13", `${root}/..data`, { type: "dir" })
  await link("..data/fn", `${root}/fn`, { type: "dir" })
  const worker = await startWorker({}, ENV, [], { root })
  try {
    const first = await answer(worker.origin, "fn")
    expectEqual(first.status, 200, "first status")
    expectEqual(first.text.startsWith("old:"), true, `the first call: ${first.text}`)
    await Deno.writeTextFile(`${real}/fn/index.ts`, versioned("new"))
    expectEveryCopyOnOld(await answersUntilSecondCopy(worker.origin))
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(root, { recursive: true })
  }
})
