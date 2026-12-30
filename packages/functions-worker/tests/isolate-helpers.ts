/**
 * Shared by the isolate tests: the environment that turns per-function isolates on, a call that
 * reports status, body and time, and a pinger that proves other functions keep answering while one
 * is being stopped.
 */

import { IsolatePool } from "../isolate-pool.ts"
import type { PoolOptions } from "../isolate-pool.ts"
import type { FunctionContext } from "../invocation.ts"

export const MEMORY_MB = "256"
export const CPU_SOFT_MS = "1500"
export const CPU_HARD_MS = "2000"

/** The whole environment with the three isolate limits set; `extra` overrides any of them. */
export function isolateEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...Deno.env.toObject(),
    SUPATYPE_FUNCTION_MEMORY_MB: MEMORY_MB,
    SUPATYPE_FUNCTION_CPU_SOFT_MS: CPU_SOFT_MS,
    SUPATYPE_FUNCTION_CPU_HARD_MS: CPU_HARD_MS,
    ...extra,
  }
}

/** The whole environment with every isolate variable removed, whatever the run that started us set. */
export function plainEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env = Deno.env.toObject()
  for (const name of Object.keys(env)) if (name.startsWith("SUPATYPE_FUNCTION_") && /MEMORY_MB|CPU_/.test(name)) delete env[name]
  return { ...env, ...extra }
}

export interface Answer {
  status: number
  text: string
  ms: number
}

/** GET `path` on the worker; a call that does not answer within `timeoutMs` throws. */
export async function answer(origin: string, path: string, timeoutMs = 8000): Promise<Answer> {
  const start = performance.now()
  const res = await fetch(`${origin}/functions/v1/${path}`, { signal: AbortSignal.timeout(timeoutMs) })
  const text = await res.text()
  return { status: res.status, text, ms: performance.now() - start }
}

/** The `reason` of a 546 body, or undefined when the body is not a worker-limit answer. */
export function limitReason(text: string): string | undefined {
  const body: unknown = JSON.parse(text)
  if (typeof body !== "object" || body === null) return undefined
  const ok = "error" in body && body.error === "WORKER_LIMIT" && "code" in body && body.code === "worker_limit"
  return ok && "reason" in body && typeof body.reason === "string" ? body.reason : undefined
}

export interface Neighbour {
  ok: number
  failed: number
}

/** Calls `path` every 25 ms until `work` settles, counting the answers that were 200 and those that were not. */
export async function whileServing<T>(origin: string, path: string, work: Promise<T>): Promise<{ result: T; neighbour: Neighbour }> {
  const neighbour: Neighbour = { ok: 0, failed: 0 }
  let running = true
  const pinger = (async () => {
    while (running) {
      const res = await answer(origin, path, 3000).catch(() => undefined)
      if (res?.status === 200) neighbour.ok++
      else neighbour.failed++
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  })()
  try {
    return { result: await work, neighbour }
  } finally {
    running = false
    await pinger
  }
}

export const HELLO = 'export default () => new Response("hello ok")\n'

const CTX: FunctionContext = { executionId: "test", functionName: "fn", url: "http://api", publicUrl: "http://api", anonKey: "anon", region: "local", env: {} }

/** Functions served by a pool on the test's own thread, so a test can stall the supervisor or read what it did. */
export interface Served {
  /** Calls `fn`, or the function named, with the query given. */
  call(target?: string, init?: RequestInit): Promise<Response>
  /** `call`, read to its end as text; a failed call gives its error's message. */
  text(target?: string): Promise<string>
  /** What the pool stopped an isolate for. */
  readonly stops: string[]
  /** Everything else the pool said it did. */
  readonly events: string[]
  /** The lines functions logged. */
  readonly lines: string[]
}

/** Runs `test` over a pool serving `functions` (source by name) and closes it. */
export async function withPool(functions: Record<string, string>, options: Partial<PoolOptions>, test: (served: Served) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir()
  const entrypoints: Record<string, string> = {}
  for (const [name, source] of Object.entries(functions)) {
    await Deno.writeTextFile(`${dir}/${name}.ts`, source)
    entrypoints[name] = new URL(`file://${dir}/${name}.ts`).href
  }
  const stops: string[] = []
  const events: string[] = []
  const lines: string[] = []
  const pool = new IsolatePool(entrypoints, {
    limits: { memoryMb: 256 },
    forwardingSecret: "",
    stackOrigin: null,
    env: {},
    onLog: ({ message }) => lines.push(message),
    onEvent: (level, message) => (level === "error" ? stops : events).push(message),
    ...options,
  })
  const call = (target = "fn", init?: RequestInit): Promise<Response> => pool.fetch(target.split("?")[0]!, new Request(`http://worker/${target}`, init), CTX)
  try {
    await test({ stops, events, lines, call, text: (target) => call(target).then((res) => res.text()).catch((err: Error) => err.message) })
  } finally {
    pool.close()
    await Deno.remove(dir, { recursive: true })
  }
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
