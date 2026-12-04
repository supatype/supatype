/**
 * Shared by the isolate tests: the environment that turns per-function isolates on, a call that
 * reports status, body and time, and a pinger that proves other functions keep answering while one
 * is being stopped.
 */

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
