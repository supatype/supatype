/**
 * The worker's host runtime contract (`runtime.ts`). Everything the worker needs from the host
 * process happens through this contract, so a new host (Node, Bun) is one adapter module and the
 * selection in `runtime.ts`, and the shared worker modules never name a runtime-specific global.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { fileURLToPath, pathToFileURL } from "node:url"
import { runtime } from "../runtime.ts"
import { expectEqual } from "./worker-harness.ts"

function children(runtimeValue: readonly string[]): string {
  return [...runtimeValue].sort().join(",")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/** Whether a source line can be a real code reference to Deno, rather than a comment line. */
function isCodeLine(line: string): boolean {
  const trimmed = line.trim()
  return trimmed !== "" && !trimmed.startsWith("//") && !trimmed.startsWith("*") && !trimmed.startsWith("/*")
}

/** The error `run` rejects with, or undefined when it resolves. */
async function failureOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run
    return undefined
  } catch (err) {
    return err
  }
}

Deno.test("the shared runtime object and its parts are frozen", () => {
  expectEqual(runtime.name, "deno", "runtime name")
  expectEqual(Object.isFrozen(runtime), true, "runtime frozen")
  for (const key of ["env", "fs", "permissions", "signals"] as const) {
    expectEqual(Object.isFrozen(runtime[key]), true, `${key} frozen`)
  }
})

Deno.test("env reads, writes, lists and removes variables", () => {
  const name = "SUPATYPE_RUNTIME_CONTRACT_TEST"
  try {
    runtime.env.set(name, "first")
    expectEqual(runtime.env.get(name), "first", "value set")
    expectEqual(runtime.env.toObject()[name], "first", "value listed")
    runtime.env.set(name, "second")
    expectEqual(runtime.env.get(name), "second", "value replaced")
    runtime.env.delete(name)
    expectEqual(runtime.env.get(name), undefined, "value removed")
  } finally {
    runtime.env.delete(name)
  }
})

Deno.test("fs reads files, stats, resolves links and lists directories", async () => {
  const dir = await Deno.makeTempDir({ prefix: "runtime-contract-" })
  try {
    const file = `${dir}/hello.txt`
    const child = `${dir}/child`
    await Deno.writeTextFile(file, "hello")
    await Deno.mkdir(child)

    expectEqual(await runtime.fs.readTextFile(file), "hello", "file text")
    const info = await runtime.fs.stat(file)
    expectEqual(info.isFile, true, "file is a file")
    expectEqual(info.isDirectory, false, "file is not a directory")
    expectEqual(info.size, 5, "file size")
    const dirInfo = await runtime.fs.stat(child)
    expectEqual(dirInfo.isDirectory, true, "directory is a directory")
    expectEqual(await runtime.fs.realPath(file), await Deno.realPath(file), "real path")
    const entries = await Array.fromAsync(runtime.fs.readDir(dir))
    expectEqual(children(entries.map((entry) => entry.name)), "child,hello.txt", "directory entries")

    const missing = await failureOf(runtime.fs.stat(`${dir}/missing`))
    expectEqual(missing !== undefined, true, "missing stat failed")
    expectEqual(runtime.fs.isNotFound(missing), true, "missing stat is NotFound")

    const notDir = await failureOf(Array.fromAsync(runtime.fs.readDir(file)))
    expectEqual(notDir !== undefined, true, "readDir on a file failed")
    expectEqual(runtime.fs.isNotADirectory(notDir), true, "readDir on a file is NotADirectory")
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

Deno.test("permissions report a granted read path", async () => {
  const dir = await Deno.makeTempDir({ prefix: "runtime-contract-" })
  try {
    const file = `${dir}/secret.txt`
    await Deno.writeTextFile(file, "secret")
    expectEqual(await runtime.permissions.readState(file), "granted", "read state")
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

Deno.test("importModule loads a module from its URL", async () => {
  const dir = await Deno.makeTempDir({ prefix: "runtime-contract-" })
  try {
    const file = `${dir}/module.ts`
    await Deno.writeTextFile(file, "export const answer = 42\n")
    const loaded = await runtime.importModule(pathToFileURL(file).href)
    expectEqual(isRecord(loaded) && loaded.answer, 42, "loaded module export")
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

Deno.test("serve answers requests and shuts down", async () => {
  const server = runtime.serve(
    { port: 0, hostname: "127.0.0.1", onListen: () => undefined },
    (req) => new Response(`runtime ${new URL(req.url).pathname}`),
  )
  try {
    const port = server.addr.port
    expectEqual(port > 0, true, "bound port")
    const res = await fetch(`http://127.0.0.1:${port}/ping`)
    expectEqual(await res.text(), "runtime /ping", "served body")
  } finally {
    await server.shutdown()
    await server.finished
  }
})

Deno.test("isMainModule is true for a directly run script", async () => {
  const dir = await Deno.makeTempDir({ prefix: "runtime-contract-" })
  try {
    const runtimeUrl = new URL("../runtime.ts", import.meta.url).href
    const script = `${dir}/main.ts`
    await Deno.writeTextFile(
      script,
      `import { runtime } from ${JSON.stringify(runtimeUrl)}\nconsole.log(runtime.isMainModule(import.meta.url))\n`,
    )
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", "--allow-env", script],
      stdout: "piped",
      stderr: "inherit",
    }).spawn()
    const stdout = await new Response(child.stdout).text()
    const status = await child.status
    expectEqual(status.code, 0, "script exit code")
    expectEqual(stdout.trim(), "true", "script output")
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

Deno.test("no shared worker module names Deno outside the Deno adapter", async () => {
  const dir = fileURLToPath(new URL("../", import.meta.url))
  const allowed = new Set(["runtime-deno.ts", "deno.d.ts"])
  const offenders: string[] = []
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.isFile || !entry.name.endsWith(".ts") || allowed.has(entry.name)) continue
    const lines = (await Deno.readTextFile(`${dir}/${entry.name}`)).split(/\r?\n/)
    lines.forEach((line, index) => {
      if (isCodeLine(line) && /\bDeno\./.test(line)) offenders.push(`${entry.name}:${index + 1}: ${line.trim()}`)
    })
  }
  expectEqual(offenders.join("\n"), "", "Deno references outside runtime-deno.ts")
})
