/**
 * The real worker for tests: main.ts started as the image starts it, over a functions root holding
 * the functions a test gives it. Outside the image's COPY of `*.ts`, so it never ships.
 */

import { discoverRoutes } from "../discover.ts"
import { denyListFor } from "../read-denials.ts"
import { collectFunctionEnvSnapshot, managedEnvDir } from "../secret-env.ts"

const MAIN = new URL("../main.ts", import.meta.url).href

/** The secret every test worker is given unless its `env` sets SUPATYPE_WORKER_SECRET itself. */
export const WORKER_SECRET = "test-worker-secret-value"
export const SIGNATURE_HEADER = "x-supatype-worker-signature"

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

/** What a signature is made of, each with a value when left out. */
export interface Signing {
  secret?: string
  seconds?: number
  nonce?: string
}

/** The platform's signature of one call, by the runtime's own HMAC rather than the worker's. */
export async function signature(method: string, url: string, signing: Signing = {}): Promise<string> {
  const { secret = WORKER_SECRET, seconds = Math.floor(Date.now() / 1000), nonce = hex(crypto.getRandomValues(new Uint8Array(16))) } = signing
  const { pathname, search } = new URL(url)
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const text = ["supatype-worker-call-v1", seconds, nonce, method, pathname, search.slice(1)].join("\n")
  return `v1.${seconds}.${nonce}.${hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text))))}`
}

/** `fetch`, signed as the gateway signs a call only the platform may make. */
export async function platformFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set(SIGNATURE_HEADER, await signature(init.method ?? "GET", url))
  return await fetch(url, { ...init, headers })
}

export interface Worker {
  readonly origin: string
  /** The functions directory it serves. */
  readonly root: string
  readonly lines: string[]
  stop(signal?: Deno.Signal): Promise<void>
}

/**
 * A temporary functions root with `{name}/index.ts` for each entry of `functions`; a key with a `/`
 * is a file at that path instead, such as a module a function imports.
 */
async function functionsRoot(functions: Record<string, string>): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "worker-test-" })
  for (const [key, source] of Object.entries(functions)) {
    const path = key.includes("/") ? `${root}/${key}` : `${root}/${key}/index.ts`
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true })
    await Deno.writeTextFile(path, source)
  }
  return root
}

/** Collect stdout line by line, resolving once the worker says where it listens. */
function watchStdout(stream: ReadableStream<Uint8Array>, lines: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffered = ""
    const pump = async (): Promise<void> => {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        buffered += decoder.decode(chunk.value, { stream: true })
        const parts = buffered.split("\n")
        buffered = parts.pop() ?? ""
        for (const line of parts) {
          lines.push(line)
          const listening = /listening on (http:\/\/[^"\s]+)/.exec(line)
          if (listening?.[1] !== undefined) resolve(listening[1].replace("0.0.0.0", "127.0.0.1"))
        }
      }
      reject(new Error(`worker exited before listening:\n${lines.join("\n")}`))
    }
    pump().catch(reject)
  })
}

/** Collect stderr into `lines` too (a limit cut is logged at error level), and pass it on to ours. */
async function collectStderr(stream: ReadableStream<Uint8Array>, lines: string[]): Promise<void> {
  const decoder = new TextDecoder()
  let buffered = ""
  const reader = stream.getReader()
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    await Deno.stderr.write(chunk.value)
    buffered += decoder.decode(chunk.value, { stream: true })
    const parts = buffered.split("\n")
    buffered = parts.pop() ?? ""
    lines.push(...parts)
  }
}

export interface StartWorkerOptions {
  /** Model the self-host launcher (snapshot, routes, deny-read); false leaves the raw flags alone. */
  launcher?: boolean
  /** Serve an existing functions root instead of writing `functions`; it is left in place on stop. */
  root?: string
  /** The entry `deno run` is given, in place of main.ts. */
  entry?: string
}

/** Starts the worker on a free port with `env` (the whole environment) over `functions`; `flags` go to `deno run`. */
export async function startWorker(
  functions: Record<string, string>,
  env: Record<string, string>,
  flags: string[] = [],
  options: StartWorkerOptions = {},
): Promise<Worker> {
  const owned = options.root === undefined
  const root = options.root ?? await functionsRoot(functions)
  const childEnv: Record<string, string> = {
    SUPATYPE_WORKER_SECRET: WORKER_SECRET,
    ...env,
    PORT: "0",
    SUPATYPE_FUNCTIONS_ROOT: root,
  }
  const args = ["run", "--allow-net", "--allow-env", "--allow-read", ...flags]
  if (options.launcher !== false) {
    const snapshot = await collectFunctionEnvSnapshot((name) => childEnv[name], {
      functionsDir: root,
      managedDir: managedEnvDir((childEnv["SUPATYPE_FUNCTION_ENV_FILE"] ?? "").trim()),
      includeServiceRoleKey: true,
    })
    childEnv.SUPATYPE_FUNCTION_ENV_SNAPSHOT = JSON.stringify(snapshot)
    const hookRoot = (childEnv["SUPATYPE_HOOKS_ROOT"] ?? "").trim()
    const routes = {
      functions: (await discoverRoutes(root)).map((route) => ({ name: route.name, entrypoint: route.entrypoint })),
      hooks: hookRoot === ""
        ? []
        : (await discoverRoutes(hookRoot)).map((route) => ({ name: route.name, entrypoint: route.entrypoint })),
    }
    if (routes.functions.length > 0 || routes.hooks.length > 0) childEnv.SUPATYPE_FUNCTION_ROUTES = JSON.stringify(routes)
    const denied = await denyListFor("", (name) => childEnv[name] ?? Deno.env.get(name))
    if (denied !== "") args.push(`--deny-read=${denied}`)
  }
  args.push(options.entry ?? MAIN)
  const child = new Deno.Command(Deno.execPath(), {
    args,
    env: childEnv,
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
  }).spawn()
  const lines: string[] = []
  const drainingStderr = collectStderr(child.stderr, lines)
  const stop = async (signal: Deno.Signal = "SIGTERM"): Promise<void> => {
    try {
      child.kill(signal)
    } catch {
      // Already exited, which is how a worker that never listened ends.
    }
    await child.status
    await drainingStderr
    if (owned) await Deno.remove(root, { recursive: true })
  }
  try {
    return { origin: await watchStdout(child.stdout, lines), root, lines, stop }
  } catch (err) {
    await stop()
    throw err
  }
}

export function expectEqual(actual: unknown, expected: unknown, what: string): void {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}
