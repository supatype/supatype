import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve, sep } from "node:path"
import { createHmac, randomBytes } from "node:crypto"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { FUNCTIONS_WORKER_SOURCE } from "../src/generated/functions-worker-source.js"
import {
  devFunctionsEntrySource,
  functionsServeDenoArgs,
  functionsWorkerEnv,
  installFunctionsWorker,
  localWorkerRoutes,
  WORKER_RESTART_REQUEST,
  writeDevFunctionsEntry,
} from "../src/functions-worker-files.js"
import { workerDenyList } from "../src/worker-deny-list.js"
import { workerNetworkEnv } from "../src/worker-network-env.js"
import { refreshNativeFunctionsEntry } from "../src/native-functions-watch.js"
import { validateProjectConfig } from "../src/project-config.js"
import { devServiceRoleKeyPath, writeServiceRoleKeyFile, writeServiceRoleKeyFileUntilExit } from "../src/service-role-key-file.js"

/**
 * Native `dev` and `functions serve` run packages/functions-worker itself, the code the deployed
 * image runs, where they used to run a router the CLI generated to copy its rules. The copy drifted
 * three times: which export it took, who it gave the service-role key, which env files it read.
 *
 * These run the worker the CLI ships the way each command runs it, under `deno run --watch`, and
 * hold it to what the router fix gave: a named `handler` export, one broken function failing alone,
 * and the service-role key only for `functions.serviceRole` routes, across reloads.
 */

const WORKER_DIR = fileURLToPath(new URL("../../functions-worker/", import.meta.url))

/**
 * Deno's own executable, or undefined without one. Asked of Deno through a shell on Windows, where npm
 * installs `deno` as a script that only a shell can start, and the CLI starts the executable itself.
 */
function findDeno(): string | undefined {
  const found = spawnSync("deno", ["eval", "console.log(Deno.execPath())"].map((arg) => (process.platform === "win32" ? `"${arg}"` : arg)), { encoding: "utf8", shell: process.platform === "win32" })
  return found.status === 0 ? found.stdout.trim() : undefined
}

const foundDeno = findDeno()
const denoAvailable = foundDeno !== undefined
const denoBin = foundDeno ?? "deno"

const children: ChildProcess[] = []
const dirs: string[] = []

/** On Windows the whole tree goes: what Deno started would otherwise hold its port. */
function stop(child: ChildProcess): void {
  if (process.platform === "win32" && child.pid !== undefined) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" })
  } else {
    child.kill()
  }
}

afterEach(() => {
  for (const child of children.splice(0)) stop(child)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

/** A project holding `functions` (and `hooks`), and the service-role key in native dev's key file. */
interface Project {
  cwd: string
  functionsDir: string
  hooksDir: string
  workerMain: string
}

function writeFunctions(root: string, functions: Record<string, string>): void {
  for (const [name, source] of Object.entries(functions)) {
    mkdirSync(join(root, name), { recursive: true })
    writeFileSync(join(root, name, "index.ts"), source)
  }
}

function project(functions: Record<string, string>, hooks: Record<string, string> = {}): Project {
  const cwd = tempDir("supatype-worker-")
  writeFunctions(join(cwd, "functions"), functions)
  writeFunctions(join(cwd, "hooks"), hooks)
  writeServiceRoleKeyFile(devServiceRoleKeyPath(cwd), "service-secret")
  const workerMain = installFunctionsWorker(tempDir("supatype-cache-"))
  return { cwd, functionsDir: join(cwd, "functions"), hooksDir: join(cwd, "hooks"), workerMain }
}

/**
 * The environment native dev's server gives Deno: its own, which carries the key itself, plus the
 * worker's. `admin` is the one function `functions.serviceRole` lists.
 */
function devEnv(p: Project): Record<string, string> {
  const config = validateProjectConfig(
    {
      project: { name: "native-parity" },
      server: {},
      app: { mode: "none" },
      database: { provider: "native" },
      functions: { serviceRole: ["admin"] },
    },
    "supatype.config.ts",
  )
  return {
    ...functionsWorkerEnv({ cwd: p.cwd, config, functionsDir: p.functionsDir, keyPath: devServiceRoleKeyPath(p.cwd) }),
    SUPATYPE_SERVICE_ROLE_KEY: "service-secret",
    SUPATYPE_WORKER_SECRET: "worker-secret",
  }
}

/** Stands in for the value each run is given: one is enough here, where nothing tries to guess it. */
const RESTART_TOKEN = "restart-token"

const LISTENING = /listening on http:\/\/[^:]+:(\d+)/g

/** A worker under Deno, and a wait for the `times`-th match of a pattern in what it prints. */
interface RunningWorker {
  /** Resolves with the match, or rejects with the output if Deno exits or 30s pass first. */
  printed(pattern: RegExp, times: number): Promise<RegExpMatchArray>
  /** Its address once it has started `times` times (more than once only under `--watch`). */
  listening(times: number): Promise<string>
  /** How many times it has printed a pattern so far. */
  count(pattern: RegExp): number
}

/** What a worker has printed so far, whether it has exited, and who to tell when either changes. */
interface CapturedOutput {
  output: () => string
  exited: () => boolean
  waiters: Set<() => void>
}

/**
 * Runs the worker `start` starts, and starts it again in a new process each time it asks, as the
 * server and `functions serve` do. Collects what it prints, calling every waiter whenever more
 * arrives or it exits.
 */
function superviseWorker(start: () => ChildProcess): CapturedOutput {
  let output = ""
  let exited = false
  const waiters = new Set<() => void>()
  const tell = (): void => {
    for (const check of waiters) check()
  }
  const run = (): void => {
    const child = start()
    children.push(child)
    let restarting = false
    let printed = ""
    const onData = (chunk: Buffer): void => {
      output += chunk.toString()
      printed += chunk.toString()
      if (!restarting && printed.split("\n").includes(`${WORKER_RESTART_REQUEST.request} ${RESTART_TOKEN}`)) {
        restarting = true
        stop(child)
      }
      tell()
    }
    child.stdout?.on("data", onData)
    child.stderr?.on("data", onData)
    child.on("exit", () => {
      if (restarting) return run()
      exited = true
      tell()
    })
  }
  run()
  return { output: () => output, exited: () => exited, waiters }
}

/** Resolves with the `times`-th match of `pattern`, or rejects with the output on exit or after 30s. */
function waitForOutput(seen: CapturedOutput, pattern: RegExp, times: number): Promise<RegExpMatchArray> {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g")
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      seen.waiters.delete(check)
      reject(new Error(`worker did not print ${pattern} ${times} time(s):\n${seen.output()}`))
    }, 30_000)
    const check = (): void => {
      const match = [...seen.output().matchAll(global)][times - 1]
      if (match === undefined && !seen.exited()) return
      clearTimeout(timer)
      seen.waiters.delete(check)
      if (match !== undefined) resolve(match)
      else reject(new Error(`worker exited:\n${seen.output()}`))
    }
    seen.waiters.add(check)
    check()
  })
}

/** Runs `deno <args>` on a free port with `env` over this process's own environment. */
function startDeno(args: readonly string[], env: Record<string, string>): RunningWorker {
  const seen = superviseWorker(() =>
    spawn(denoBin, [...args], { env: { ...process.env, PORT: "0", [WORKER_RESTART_REQUEST.tokenEnv]: RESTART_TOKEN, ...env } }))
  const printed = (pattern: RegExp, times: number): Promise<RegExpMatchArray> => waitForOutput(seen, pattern, times)
  return {
    printed,
    listening: async (times) => `http://127.0.0.1:${(await printed(LISTENING, times))[1]}`,
    count: (pattern) => [...seen.output().matchAll(new RegExp(pattern.source, "g"))].length,
  }
}

/** Native dev's worker: the entry the CLI writes, run as the server runs it. */
function startDevWorker(p: Project): RunningWorker {
  const entry = writeDevFunctionsEntry(p.cwd, localWorkerRoutes(p.functionsDir, p.hooksDir), p.workerMain, p.hooksDir)
  const env = devEnv(p)
  const denied = workerDenyList(denoBin, p.workerMain, { cwd: p.cwd, env: { ...process.env, ...env } })
  return startDeno(["run", "--watch", "--allow-net", "--allow-env", "--allow-read", `--deny-read=${denied}`, entry], env)
}

/** Calls a hook as the server does, with a signature for this one call. */
async function callAsServer(url: string): Promise<Response> {
  const seconds = Math.floor(Date.now() / 1000)
  const nonce = randomBytes(16).toString("hex")
  const text = `supatype-worker-call-v1\n${seconds}\n${nonce}\nGET\n${new URL(url).pathname}\n`
  const signature = createHmac("sha256", "worker-secret").update(text).digest("hex")
  return await fetch(url, { headers: { "x-supatype-worker-signature": `v1.${seconds}.${nonce}.${signature}` } })
}

/** What a function reports about the key: whether its module body saw it, and what ctx gave it. */
const REPORTS_KEY = `
const seenAtImport = Deno.env.get("SUPATYPE_SERVICE_ROLE_KEY") ?? null
export default (_req: Request, ctx: { serviceRoleKey?: string }) =>
  Response.json({ seenAtImport, ctxKey: ctx.serviceRoleKey ?? null, envKey: Deno.env.get("SUPATYPE_SERVICE_ROLE_KEY") ?? null })
`

/** admin, which is listed, gets the key in ctx; hello does not; neither ever finds it in Deno.env. */
async function expectKeyOnlyForAdmin(base: string): Promise<void> {
  const admin: unknown = await (await fetch(`${base}/functions/v1/admin`)).json()
  const hello: unknown = await (await fetch(`${base}/functions/v1/hello`)).json()
  expect(admin).toEqual({ seenAtImport: null, ctxKey: "service-secret", envKey: null })
  expect(hello).toEqual({ seenAtImport: null, ctxKey: null, envKey: null })
}

describe("the worker the CLI ships", () => {
  it("is packages/functions-worker, every .ts file of it, as the image copies them", () => {
    const shipped = Object.keys(FUNCTIONS_WORKER_SOURCE).sort()
    expect(shipped).toEqual(readdirSync(WORKER_DIR).filter((name) => name.endsWith(".ts")).sort())
    for (const name of shipped) {
      const source = readFileSync(join(WORKER_DIR, name), "utf8").replace(/\r\n/g, "\n")
      expect(FUNCTIONS_WORKER_SOURCE[name], `${name} is stale: run node scripts/functions-worker-source.mjs generate`).toBe(source)
    }
  })

  it("reads .env files with the CLI's own parser, not a copy of its rules", () => {
    const cliParser = readFileSync(new URL("../src/dotenv-parse.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n")
    expect(FUNCTIONS_WORKER_SOURCE["dotenv.ts"]?.endsWith(cliParser)).toBe(true)
    expect(FUNCTIONS_WORKER_SOURCE["main.ts"]).toContain('import { prepareFunctionSecrets } from "./function-secrets.ts"')
    expect(FUNCTIONS_WORKER_SOURCE["function-secrets.ts"]).toContain('import { parseEnvText } from "./dotenv.ts"')
    expect(FUNCTIONS_WORKER_SOURCE["secret-env.ts"]).toContain('import { parseEnvText } from "./dotenv.ts"')
  })

  it("is written once per source, and rewritten when a file there was changed", () => {
    const cache = tempDir("supatype-cache-")
    const main = installFunctionsWorker(cache)
    expect(installFunctionsWorker(cache)).toBe(main)
    writeFileSync(main, "tampered")
    installFunctionsWorker(cache)
    expect(readFileSync(main, "utf8")).toBe(FUNCTIONS_WORKER_SOURCE["main.ts"])
  })

  // PR #293 CI: this passed a Windows path on every OS, and on Linux and macOS pathToFileURL read
  // "C:\cache\..." as a relative name in the working directory. The path is this machine's own, as
  // the worker's cache path always is: C:\cache\... on Windows, /cache/... elsewhere.
  it("is what native dev's entry imports, by file URL, with the functions it found named", () => {
    const main = resolve(sep, "cache", "functions-worker", "abc", "main.ts")
    const source = devFunctionsEntrySource(["admin", "hello"], main)
    expect(source).toMatch(/^import "file:\/\/\/(?:[A-Za-z]:\/)?cache\/functions-worker\/abc\/main\.ts"$/m)
    expect(source).not.toContain("%5C")
    expect(source).toContain("// Routes: admin, hello")
  })

  it("is run by functions serve under --watch on the directories it is given", () => {
    expect(functionsServeDenoArgs("/c/main.ts", ["/p/functions", "/p/hooks"], ["--env-file=/p/.env"])).toEqual([
      "run", "--allow-net", "--allow-env", "--allow-read", "--watch=/p/functions,/p/hooks", "--env-file=/p/.env", "/c/main.ts",
    ])
  })
})

describe("native dev's service-role key file", () => {
  it.skipIf(process.platform === "win32")("is readable by its owner only", () => {
    const keyPath = devServiceRoleKeyPath(tempDir("supatype-key-"))
    writeServiceRoleKeyFile(keyPath, "first")
    chmodSync(keyPath, 0o644)
    writeServiceRoleKeyFile(keyPath, "second")
    expect(statSync(keyPath).mode & 0o777).toBe(0o600)
    expect(readFileSync(keyPath, "utf8")).toBe("second")
  })

  it("is removed again when the process exits", () => {
    const keyPath = devServiceRoleKeyPath(tempDir("supatype-key-"))
    const before = process.listeners("exit")
    writeServiceRoleKeyFileUntilExit(keyPath, "k")
    const added = process.listeners("exit").filter((listener) => !before.includes(listener))
    expect(added).toHaveLength(1)
    expect(existsSync(keyPath)).toBe(true)
    for (const listener of added) {
      process.removeListener("exit", listener)
      listener.call(process, 0)
    }
    expect(existsSync(keyPath)).toBe(false)
  })
})

describe.skipIf(!denoAvailable)("native dev's worker under Deno", () => {
  it("serves a function whose only export is a named handler", async () => {
    const base = await startDevWorker(project({ named: `export const handler = () => new Response("named ok")\n` })).listening(1)
    expect(await (await fetch(`${base}/functions/v1/named`)).text()).toBe("named ok")
  }, 60_000)

  it("answers a function that failed to load with a 500 naming it, and serves the others", async () => {
    const base = await startDevWorker(project({
      empty: `export const other = 1\n`,
      syntax: `export default (\n`,
      throws: `throw new Error("boom-at-import")\n`,
      hello: `export default () => new Response("hello ok")\n`,
    })).listening(1)
    expect(await (await fetch(`${base}/functions/v1/hello`)).text()).toBe("hello ok")
    const failures: Record<string, RegExp> = {
      empty: /^Function "empty" failed to load: .*neither a default export nor a named "handler"/s,
      syntax: /^Function "syntax" failed to load: /,
      throws: /^Function "throws" failed to load: .*boom-at-import/s,
    }
    for (const [name, message] of Object.entries(failures)) {
      const res = await fetch(`${base}/functions/v1/${name}`)
      expect(res.status).toBe(500)
      expect(await res.json()).toMatchObject({ error: "function_load_failed", message: expect.stringMatching(message) as unknown })
    }
  }, 60_000)

  it("withholds the service-role key from the environment and grants it only to listed routes", async () => {
    await expectKeyOnlyForAdmin(await startDevWorker(project({ admin: REPORTS_KEY, hello: REPORTS_KEY })).listening(1))
  }, 60_000)

  it("grants the key to a hook, which only the server can call, as the deployed worker does", async () => {
    const base = await startDevWorker(project({ hello: REPORTS_KEY }, { audit: REPORTS_KEY })).listening(1)
    expect(await (await callAsServer(`${base}/functions/v1/hooks/audit`)).json()).toMatchObject({ ctxKey: "service-secret", envKey: null })
  }, 60_000)

  // A reload would evaluate the worker again in the same process, without the worker secret, so the
  // worker asks for a new process and hooks go on being served.
  it("still serves hooks after a file changes, in a new process", async () => {
    const p = project({ hello: REPORTS_KEY }, { audit: REPORTS_KEY })
    const worker = startDevWorker(p)
    await worker.listening(1)
    appendFileSync(join(p.functionsDir, "hello", "index.ts"), "\n// changed\n")
    const base = await worker.listening(2)
    expect((await callAsServer(`${base}/functions/v1/hooks/audit`)).status).toBe(200)
    expect((await fetch(`${base}/functions/v1/hooks/audit`)).status).toBe(503)
    expect(worker.count(new RegExp(WORKER_RESTART_REQUEST.request))).toBe(1)
  }, 60_000)

  it("asks for a new process with the text the CLI looks for", () => {
    const { request, tokenEnv } = WORKER_RESTART_REQUEST
    expect(FUNCTIONS_WORKER_SOURCE["restart-request.ts"]).toContain(`RESTART_REQUEST = "${request}"`)
    expect(FUNCTIONS_WORKER_SOURCE["restart-request.ts"]).toContain(`TOKEN_ENV = "${tokenEnv}"`)
  })

  // The first evaluation takes the key out of the environment, so the key has to come from its file
  // every time.
  it("still grants the key after deno run --watch reloads the worker", async () => {
    const p = project({ admin: REPORTS_KEY, hello: REPORTS_KEY })
    const worker = startDevWorker(p)
    await worker.listening(1)
    appendFileSync(join(p.functionsDir, "hello", "index.ts"), "\n// changed\n")
    await expectKeyOnlyForAdmin(await worker.listening(2))
  }, 60_000)

  it("still grants the key once a function that failed to load is fixed under --watch", async () => {
    const p = project({ admin: `export const other = 1\n`, hello: REPORTS_KEY })
    const worker = startDevWorker(p)
    await worker.printed(/neither a default export nor a named \\?"handler/, 1)
    await worker.listening(1)
    writeFileSync(join(p.functionsDir, "admin", "index.ts"), REPORTS_KEY)
    await expectKeyOnlyForAdmin(await worker.listening(2))
  }, 60_000)

  // An evaluation can end in ways the worker never sees coming: here a function's floating promise
  // rejects with nothing to catch it, and Deno ends the evaluation without dispatching "unload".
  it("still grants the key after an evaluation dies of an unhandled rejection under --watch", async () => {
    const p = project({ admin: REPORTS_KEY, hello: REPORTS_KEY })
    const adminPath = join(p.functionsDir, "admin", "index.ts")
    const worker = startDevWorker(p)
    await worker.listening(1)
    writeFileSync(adminPath, `Promise.reject(new Error("unhandled-boom"))\n${REPORTS_KEY}`)
    await worker.printed(/unhandled-boom/, 1)
    // Deno only watches again once it has said so; a fix saved before that is never seen.
    await worker.printed(/Restarting on file change/, 1)
    const started = worker.count(LISTENING)
    writeFileSync(adminPath, REPORTS_KEY)
    await expectKeyOnlyForAdmin(await worker.listening(started + 1))
  }, 60_000)

  it("serves a hook added while it runs, once the watch rewrites the entry", async () => {
    const p = project({ hello: REPORTS_KEY })
    const worker = startDevWorker(p)
    await worker.listening(1)
    writeFunctions(p.hooksDir, { audit: REPORTS_KEY })
    expect(refreshNativeFunctionsEntry(p, ["hello"])).toEqual(["hello", "hooks/audit"])
    const base = await worker.listening(2)
    expect(await (await callAsServer(`${base}/functions/v1/hooks/audit`)).json()).toMatchObject({ ctxKey: "service-secret" })
  }, 60_000)

  it("serves a project's hooks when it has no functions directory", async () => {
    const base = await startDevWorker(project({}, { audit: REPORTS_KEY })).listening(1)
    expect(await (await callAsServer(`${base}/functions/v1/hooks/audit`)).json()).toMatchObject({ ctxKey: "service-secret" })
  }, 60_000)

  it("serves a function added while it runs, once the watch rewrites the entry", async () => {
    const p = project({ hello: `export default () => new Response("hello ok")\n` })
    const worker = startDevWorker(p)
    await worker.listening(1)
    writeFunctions(p.functionsDir, { late: `export default () => new Response("late ok")\n` })
    expect(refreshNativeFunctionsEntry(p, ["hello"])).toEqual(["hello", "late"])
    const base = await worker.listening(2)
    expect(await (await fetch(`${base}/functions/v1/late`)).text()).toBe("late ok")
  }, 60_000)
})

describe.skipIf(!denoAvailable)("functions serve's worker under Deno", () => {
  it("serves a function added while it runs, and still grants only the listed route the key", async () => {
    const p = project({ admin: REPORTS_KEY })
    const env = devEnv(p)
    const denied = workerDenyList(denoBin, p.workerMain, { cwd: p.cwd, env: { ...process.env, ...env } })
    const worker = startDeno(functionsServeDenoArgs(p.workerMain, [p.functionsDir], [], denied), env)
    await worker.listening(1)
    writeFunctions(p.functionsDir, { hello: REPORTS_KEY })
    await worker.listening(2)
    // The folder and its file are two changes, so Deno may reload once more: ask until it settles.
    await eventually(async () => expectKeyOnlyForAdmin(await worker.listening(worker.count(LISTENING))))
  }, 60_000)

  it("starts every isolate with the proxy settings the serve was started with", async () => {
    const p = project({
      changes: 'export default () => { Deno.env.set("HTTP_PROXY", "http://changed.example"); return new Response("changed") }',
      reports: 'export default () => Response.json([process.env.HTTP_PROXY, Deno.env.get("HTTP_PROXY") ?? null])',
    })
    const env = { ...devEnv(p), SUPATYPE_FUNCTION_MEMORY_MB: "256", HTTP_PROXY: "http://proxy.example" }
    const network = workerNetworkEnv({ denoBin, workerMain: p.workerMain, envFileArgs: [], env: { ...process.env, ...env } })
    const denied = workerDenyList(denoBin, p.workerMain, { cwd: p.cwd, env: { ...process.env, ...env } })
    const worker = startDeno(functionsServeDenoArgs(p.workerMain, [p.functionsDir], network.args, denied), { ...env, ...network.env })
    const base = await worker.listening(1)
    expect(await (await fetch(`${base}/functions/v1/changes`)).text()).toBe("changed")
    expect(await (await fetch(`${base}/functions/v1/reports`)).json()).toEqual(["http://proxy.example", null])
  }, 60_000)

  it("keeps function code out of the project's .env and the CLI's credentials", async () => {
    const reader = `export default async () => Response.json(await Promise.all(["../../.env", "../../.supatype/cloud.json"].map(
      (path) => Deno.readTextFile(new URL(path, import.meta.url)).then(() => "read", (e) => e.name),
    )))\n`
    const p = project({ reader })
    writeFileSync(join(p.cwd, ".env"), "SECRET=1\n")
    writeFileSync(join(p.cwd, ".supatype", "cloud.json"), "{}")
    const env = devEnv(p)
    const denied = workerDenyList(denoBin, p.workerMain, { cwd: p.cwd, env: { ...process.env, ...env } })
    const worker = startDeno(functionsServeDenoArgs(p.workerMain, [p.functionsDir], [], denied), env)
    const base = await worker.listening(1)
    expect(await (await fetch(`${base}/functions/v1/reader`)).json()).toEqual(["NotCapable", "NotCapable"])
  }, 60_000)
})

/** Runs `check` until it passes, for up to 15s, rethrowing its last failure. */
async function eventually(check: () => Promise<void>): Promise<void> {
  const deadline = Date.now() + 15_000
  for (;;) {
    try {
      return await check()
    } catch (err) {
      if (Date.now() > deadline) throw err
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
}
