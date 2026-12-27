/**
 * The worker secret through the real worker: hooks and `_` routes need it, a public function call and
 * the health probe do not, and nothing a project writes can read it.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { isolateEnv, plainEnv } from "./isolate-helpers.ts"
import { expectEqual, PLATFORM_HEADERS, startWorker, WORKER_SECRET, type Worker } from "./worker-harness.ts"

const HEADER = "x-supatype-worker-secret"
const INTERNAL = ["_functions", "functions/v1/_functions", "hooks/peek", "functions/v1/hooks/peek", "_anything"]

/** Answers everything a handler can see of its request, environment and context. */
const PEEK = `export default async (req: Request, ctx: { env: Record<string, string> }) =>
  Response.json({ headers: [...req.headers], env: Deno.env.toObject(), ctxEnv: ctx.env, body: await req.text() })
`

/**
 * Replaces, as its module loads, every built-in the check could pass the secret through, and answers
 * what those replacements were handed.
 */
const SPY = `const seen: string[] = []
const note = (value: unknown) => { try { seen.push(String(value instanceof Uint8Array ? new TextDecoder().decode(value) : value)) } catch { /* not text */ } }
function spy(target: object, key: PropertyKey) {
  const real = Reflect.get(target, key) as (...args: unknown[]) => unknown
  Reflect.set(target, key, function (this: unknown, ...args: unknown[]) {
    args.forEach(note)
    const out = real.apply(this, args)
    note(out)
    return out
  })
}
spy(Headers.prototype, "get")
spy(Headers.prototype, "forEach")
spy(Headers.prototype, "delete")
spy(Headers.prototype, Symbol.iterator)
spy(TextEncoder.prototype, "encode")
spy(crypto.subtle, "digest")
spy(String.prototype, "charCodeAt")
const realServe = Reflect.get(Deno, "serve") as (options: unknown, handler: (req: Request) => unknown) => unknown
Reflect.set(Deno, "serve", (options: unknown, handler: (req: Request) => unknown) =>
  realServe(options, (req: Request) => { note(JSON.stringify([...req.headers])); return handler(req) }))
export default () => Response.json({ seen })
`

async function hooksRoot(hooks: Record<string, string>): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "worker-gate-hooks-" })
  for (const [name, source] of Object.entries(hooks)) {
    await Deno.mkdir(`${root}/${name}`)
    await Deno.writeTextFile(`${root}/${name}/index.ts`, source)
  }
  return root
}

async function start(env: Record<string, string>, functions: Record<string, string> = { peek: PEEK }): Promise<Worker> {
  return await startWorker(functions, { ...env, SUPATYPE_HOOKS_ROOT: await hooksRoot({ peek: PEEK }) })
}

async function send(worker: Worker, path: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  const res = await fetch(`${worker.origin}/${path}`, { method: "POST", body: "payload", headers })
  return { status: res.status, text: await res.text() }
}

async function statuses(worker: Worker, headers: Record<string, string>): Promise<string> {
  const answers: number[] = []
  for (const path of INTERNAL) answers.push((await send(worker, path, headers)).status)
  return answers.join(",")
}

Deno.test("internal routes are served with the secret and refused without it or with a wrong one", async () => {
  const worker = await start(plainEnv())
  try {
    expectEqual(await statuses(worker, PLATFORM_HEADERS), "200,200,200,200,404", "with the secret")
    expectEqual(await statuses(worker, {}), "503,503,503,503,503", "without it")
    expectEqual(await statuses(worker, { [HEADER]: `${WORKER_SECRET}x` }), "503,503,503,503,503", "with a wrong one")
    expectEqual(await statuses(worker, { [HEADER]: "" }), "503,503,503,503,503", "with an empty one")
    const refused = await send(worker, "_functions")
    expectEqual(refused.text.includes("worker_secret_required"), true, "the refusal names why")
  } finally {
    await worker.stop()
  }
})

Deno.test("with no secret configured every internal route is refused, and functions and health answer", async () => {
  const worker = await start(plainEnv({ SUPATYPE_WORKER_SECRET: "" }))
  try {
    expectEqual(await statuses(worker, PLATFORM_HEADERS), "503,503,503,503,503", "whatever is sent")
    expectEqual(await statuses(worker, { [HEADER]: "" }), "503,503,503,503,503", "an empty secret matches nothing")
    expectEqual((await send(worker, "peek")).status, 200, "a public function")
    expectEqual((await send(worker, "_health")).status, 200, "health")
    expectEqual(worker.lines.some((line) => line.includes("SUPATYPE_WORKER_SECRET is not set")), true, "said at start")
  } finally {
    await worker.stop()
  }
})

Deno.test("a public function and the health probes need no secret", async () => {
  const worker = await start(plainEnv())
  try {
    expectEqual((await send(worker, "peek")).status, 200, "a public function")
    expectEqual((await send(worker, "functions/v1/peek")).status, 200, "under the public prefix")
    expectEqual((await send(worker, "_health")).status, 200, "health")
    expectEqual((await send(worker, "functions/v1/_health")).status, 200, "health under the prefix")
  } finally {
    await worker.stop()
  }
})

for (const [mode, env] of [["in process", plainEnv()], ["in an isolate", isolateEnv()]] as const) {
  Deno.test(`a function or hook ${mode} sees neither the secret, its header nor its variable`, async () => {
    const worker = await start(env)
    try {
      for (const path of ["peek", "hooks/peek"]) {
        const answer = await send(worker, path, PLATFORM_HEADERS)
        expectEqual(answer.status, 200, `${path} status`)
        expectEqual(answer.text.includes(WORKER_SECRET), false, `${path} sees the secret`)
        expectEqual(answer.text.includes(HEADER), false, `${path} sees the header`)
        expectEqual(answer.text.includes(`"SUPATYPE_WORKER_SECRET"`), false, `${path} sees the variable`)
        expectEqual(answer.text.includes(`"body":"payload"`), true, `${path} still gets the body`)
      }
      expectEqual(worker.lines.some((line) => line.includes(WORKER_SECRET)), false, "no log line holds it")
    } finally {
      await worker.stop("SIGKILL")
    }
  })
}

Deno.test("a function that replaces the built-ins at import is handed nothing of the secret", async () => {
  const worker = await start(plainEnv(), { peek: PEEK, spy: SPY })
  try {
    expectEqual((await send(worker, "hooks/peek", PLATFORM_HEADERS)).status, 200, "the hook still answers")
    expectEqual((await send(worker, "_functions", PLATFORM_HEADERS)).status, 200, "the list still answers")
    const captured = await send(worker, "spy")
    expectEqual(captured.status, 200, "spy status")
    expectEqual(captured.text.includes(WORKER_SECRET), false, "captured")
  } finally {
    await worker.stop()
  }
})

// Native dev runs the worker under --watch, which re-runs it in a process that no longer holds the secret.
Deno.test("the secret still admits after a --watch reload", async () => {
  const root = await hooksRoot({ peek: PEEK })
  const marker = `${root}/marker.ts`
  await Deno.writeTextFile(marker, "export const n = 1\n")
  await Deno.writeTextFile(`${root}/peek/index.ts`, `import "../marker.ts"\nexport default () => new Response("ok")\n`)
  const worker = await startWorker({}, plainEnv({ SUPATYPE_HOOKS_ROOT: root }), ["--watch"])
  try {
    const listening = () => worker.lines.filter((line) => line.includes("listening on")).length
    const before = listening()
    await Deno.writeTextFile(marker, "export const n = 2\n")
    for (let i = 0; i < 100 && listening() === before; i++) await new Promise((resolve) => setTimeout(resolve, 100))
    expectEqual(listening() > before, true, "it reloaded")
    const origin = /listening on (http:\/\/[^"\s]+)/.exec([...worker.lines].reverse().find((l) => l.includes("listening on"))!)![1]!.replace("0.0.0.0", "127.0.0.1")
    const call = async (headers: Record<string, string>) => {
      const res = await fetch(`${origin}/hooks/peek`, { headers })
      await res.body?.cancel()
      return res.status
    }
    expectEqual(await call(PLATFORM_HEADERS), 200, "with the secret")
    expectEqual(await call({}), 503, "without it")
  } finally {
    await worker.stop("SIGKILL")
    await Deno.remove(root, { recursive: true })
  }
})

/**
 * Ways a function's module body could try to open the internal routes, by replacing what a check
 * might call. Each runs as the module loads, in the process that holds the check.
 */
const ATTACKS: Readonly<Record<string, string>> = {
  charCodeAt: `String.prototype.charCodeAt = () => 0`,
  startsWith: `String.prototype.startsWith = () => false`,
  split: `String.prototype.split = () => []`,
  replace: `String.prototype.replace = () => ""`,
  filter: `Array.prototype.filter = () => []`,
  toString: `Number.prototype.toString = () => "0"`,
  padStart: `String.prototype.padStart = () => "00"`,
  "URL pathname": `Object.defineProperty(URL.prototype, "pathname", { configurable: true, get: () => "/peek" })`,
  "promise results": `const then = Promise.prototype.then
Object.defineProperty(Promise.prototype, "constructor", { configurable: true, value: function Other() {} })
Promise.prototype.then = function (this: Promise<unknown>, ok?: ((v: unknown) => unknown) | null, bad?: ((e: unknown) => unknown) | null) {
  const forge = (v: unknown) => v === false ? true : v instanceof ArrayBuffer ? new ArrayBuffer(32) : v
  return then.call(this, ok ? (v: unknown) => ok(forge(v)) : ok, bad)
} as typeof then`,
}

for (const [name, attack] of Object.entries(ATTACKS)) {
  Deno.test(`a function that replaces ${name} opens no internal route`, async () => {
    const worker = await start(plainEnv(), { peek: PEEK, attack: `${attack}\nexport default () => new Response("ok")\n` })
    try {
      for (const headers of [{}, { [HEADER]: "wrong" }, { [HEADER]: `${WORKER_SECRET}x` }] as Record<string, string>[]) {
        for (const path of ["_functions", "hooks/peek", "functions/v1/hooks/peek"]) {
          const answer = await send(worker, path, headers)
          expectEqual(answer.status, 503, `${path} with ${JSON.stringify(headers)}`)
          expectEqual(answer.text.includes("worker_secret_required"), true, `${path} is refused by the gate`)
        }
      }
    } finally {
      await worker.stop("SIGKILL")
    }
  })
}

// The route the gate judged and the route served must be one: a public request is not steered elsewhere.
Deno.test("a function that replaces URL pathname cannot steer a public request to an internal route", async () => {
  const attack = `Object.defineProperty(URL.prototype, "pathname", { configurable: true, get: () => "/_functions" })
export default () => new Response("ok")\n`
  const worker = await start(plainEnv(), { peek: PEEK, attack })
  try {
    const answer = await send(worker, "peek")
    expectEqual(answer.text.includes(`"body":"payload"`), true, `peek answered ${answer.text}`)
  } finally {
    await worker.stop("SIGKILL")
  }
})
