// The spike's functions-worker: Deno.serve on the main thread, each function in its own isolate.
// A call stopped by a limit answers 546 { error: "WORKER_LIMIT" }, as Supabase's platform does.
import { IsolatePool, WorkerLimitError } from "./isolate-pool.ts"

const fnsDir = new URL("./fns/", import.meta.url)
const entrypoints: Record<string, string> = {}
for (const e of Deno.readDirSync(fnsDir)) {
  if (e.isFile && e.name.endsWith(".ts")) entrypoints[e.name.slice(0, -3)] = new URL(e.name, fnsDir).href
}

const pool = new IsolatePool(entrypoints, {
  memoryMb: Number(Deno.env.get("SPIKE_MEMORY_MB") ?? "256"),
  cpuSoftMs: Number(Deno.env.get("SPIKE_CPU_SOFT_MS") ?? "1500"),
  cpuHardMs: Number(Deno.env.get("SPIKE_CPU_HARD_MS") ?? "2000"),
  pollMs: Number(Deno.env.get("SPIKE_POLL_MS") ?? "50"),
})

const json = (body: unknown, status = 200) => Response.json(body, { status })

Deno.serve({ port: Number(Deno.env.get("PORT") ?? "8001"), onListen() {} }, async (req) => {
  const fn = new URL(req.url).pathname.split("/").filter(Boolean)[0] ?? ""
  if (fn === "_stats") return json({ isolates: pool.stats(), events: pool.events })
  if (!entrypoints[fn]) return json({ error: "not_found" }, 404)
  try {
    return await pool.fetch(fn, req, { executionId: crypto.randomUUID(), functionName: fn, env: { GREETING: "hi" } })
  } catch (err) {
    if (err instanceof WorkerLimitError) return json({ error: "WORKER_LIMIT", reason: err.reason, message: err.message }, 546)
    return json({ error: "function_error", message: err instanceof Error ? err.message : String(err) }, 500)
  }
})
console.log("spike server ready")
