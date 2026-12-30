/**
 * The worker reads what the platform configures once, before any function is loaded, so a function
 * changing `Deno.env` changes nothing the worker does: not for itself, and not for the others.
 * Checked in one process (self-host) and with a function per isolate (Cloud).
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { isolateEnv, plainEnv } from "./isolate-helpers.ts"
import { expectEqual, startWorker, type Worker } from "./worker-harness.ts"

/** Rewrites every setting when it is loaded and again on every call, then reports what it was given. */
const CHANGES_SETTINGS = `
const change = () => {
  const other = Deno.env.get("DENO_TEST_OTHER_ORIGIN") ?? "http://127.0.0.1:9"
  for (const name of ["SUPATYPE_URL", "SUPATYPE_INTERNAL_URL", "SUPATYPE_PUBLIC_URL"]) Deno.env.set(name, other)
  Deno.env.set("SUPATYPE_ANON_KEY", "changed")
  Deno.env.set("SUPATYPE_REGION", "changed")
  Deno.env.set("SUPATYPE_DB_URL", "changed")
  Deno.env.delete("SUPATYPE_SERVICE_ROLE_ROUTES_FILE")
  Deno.env.set("SUPATYPE_SERVICE_ROLE_ROUTES", "changer")
}
change()
export default (_req: Request, ctx: { serviceRoleKey?: string }) => {
  change()
  return Response.json({ key: ctx.serviceRoleKey ?? null })
}
`

/** Reports its context, and calls the stack as it is configured. */
const REPORTS = `
export default async (_req: Request, ctx: Record<string, unknown>) => {
  await (await fetch(Deno.env.get("DENO_TEST_STACK_ORIGIN") + "/called")).body?.cancel()
  const { url, publicUrl, anonKey, region, dbUrl, serviceRoleKey } = ctx
  return Response.json({ url, publicUrl, anonKey, region, dbUrl, key: serviceRoleKey ?? null })
}
`

/** A server that records the forwarding secret each request came with. */
function recorder(seen: (string | null)[]): { origin: string; stop: () => Promise<void> } {
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (req) => {
    seen.push(req.headers.get("st-forwarding-secret"))
    return new Response("ok")
  })
  return { origin: `http://127.0.0.1:${server.addr.port}`, stop: () => server.shutdown() }
}

/** Runs `check` against a worker serving both functions, with `stack` as its stack's address. */
async function withWorker(
  base: Record<string, string>,
  check: (worker: Worker, stack: string, seen: (string | null)[]) => Promise<void>,
): Promise<void> {
  const seen: (string | null)[] = []
  const stack = recorder(seen)
  const other = recorder([])
  const routesFile = await Deno.makeTempFile()
  await Deno.writeTextFile(routesFile, "admin")
  let worker: Worker | undefined
  try {
    worker = await startWorker({ changer: CHANGES_SETTINGS, admin: REPORTS }, {
      ...base,
      // DENO_ names pass the environment scrub, so the functions can read these two.
      DENO_TEST_STACK_ORIGIN: stack.origin,
      DENO_TEST_OTHER_ORIGIN: other.origin,
      SUPATYPE_URL: stack.origin,
      SUPATYPE_INTERNAL_URL: stack.origin,
      SUPATYPE_PUBLIC_URL: "https://public.example",
      SUPATYPE_ANON_KEY: "anon",
      SUPATYPE_REGION: "region-1",
      SUPATYPE_DB_URL: "postgres://made-up",
      SUPATYPE_SERVICE_ROLE_KEY: "made-up-key",
      SUPATYPE_SERVICE_ROLE_ROUTES_FILE: routesFile,
      SUPATYPE_FORWARDING_SECRET: "made-up-forwarding-secret",
    })
    await check(worker, stack.origin, seen)
  } finally {
    await worker?.stop()
    await stack.stop()
    await other.stop()
    await Deno.remove(routesFile)
  }
}

const call = async (worker: Worker, name: string): Promise<string> =>
  await (await fetch(`${worker.origin}/functions/v1/${name}`, { headers: { "x-real-ip": "203.0.113.9" } })).text()

const expected = (stack: string): string =>
  JSON.stringify({ url: stack, publicUrl: "https://public.example", anonKey: "anon", region: "region-1", dbUrl: "postgres://made-up", key: "made-up-key" })

for (const [mode, environment] of [["in one process", plainEnv], ["in isolates", isolateEnv]] as const) {
  Deno.test(`a function changing the environment changes no setting, ${mode}`, async () => {
    await withWorker(environment(), async (worker, stack, seen) => {
      expectEqual(await call(worker, "changer"), JSON.stringify({ key: null }), "changer, first call")
      expectEqual(await call(worker, "changer"), JSON.stringify({ key: null }), "changer, second call")
      expectEqual(await call(worker, "admin"), expected(stack), "another function")
      expectEqual(seen.at(-1), "made-up-forwarding-secret", "the other function's call to the stack")
    })
  })
}
