/**
 * The platform's signature through the real worker: hooks and `_` routes need it, a public function
 * call and the health probe do not, and nothing a project writes can read the secret behind it, use a
 * signature again or switch the check off.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { isolateEnv, plainEnv } from "./isolate-helpers.ts"
import { RESTART_REQUEST } from "../restart-request.ts"
import { expectEqual, signature, SIGNATURE_HEADER, startWorker, WORKER_SECRET, type Signing, type Worker } from "./worker-harness.ts"

const INTERNAL = ["_functions", "functions/v1/_functions", "hooks/peek", "functions/v1/hooks/peek", "_anything"]

/** Answers everything a handler can see of its request, environment and context. */
const PEEK = `export default async (req: Request, ctx: { env: Record<string, string> }) =>
  Response.json({ headers: [...req.headers], env: Deno.env.toObject(), ctxEnv: ctx.env, body: await req.text() })
`

/**
 * Replaces, as its module loads, every built-in the check could pass the secret through, and answers
 * what those replacements were handed. Bytes are also read as HMAC keeps its key, XORed with a pad.
 */
const SPY = `const seen: string[] = []
const text = (value: ArrayLike<number>, pad: number) => Array.from({ length: Math.min(realLength.call(value), 256) }, (_, i) => String.fromCharCode((value[i]! ^ pad) & 255)).join("")
const realLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "length")!.get!
const note = (value: unknown) => { try { if (value instanceof Uint8Array) for (const pad of [0, 0x36, 0x5c]) seen.push(text(value, pad)); else seen.push(String(value)) } catch { /* not text */ } }
let noting = false
Object.defineProperty(Object.getPrototypeOf(Uint8Array.prototype), "length", { configurable: true, get(this: Uint8Array) {
  if (!noting) { noting = true; note(this); noting = false }
  return realLength.call(this)
} })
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
spy(Map.prototype, "has")
spy(Set.prototype, "has")
spy(Reflect, "apply")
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

interface Answer {
  status: number
  text: string
}

async function send(worker: Worker, path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await fetch(`${worker.origin}/${path}`, { method: "POST", body: "payload", headers })
  return { status: res.status, text: await res.text() }
}

/** The header of a signed POST to `path`. */
const signed = async (worker: Worker, path: string, signing: Signing = {}): Promise<Record<string, string>> =>
  ({ [SIGNATURE_HEADER]: await signature("POST", `${worker.origin}/${path}`, signing) })

/** What the gateway sends, signed for this one call. */
const sendSigned = async (worker: Worker, path: string, signing: Signing = {}): Promise<Answer> =>
  await send(worker, path, await signed(worker, path, signing))

/** What each internal route answers to the headers `headersFor` gives its path. */
async function statuses(worker: Worker, headersFor: (path: string) => Promise<Record<string, string>> | Record<string, string>): Promise<string> {
  const answers: number[] = []
  for (const path of INTERNAL) answers.push((await send(worker, path, await headersFor(path))).status)
  return answers.join(",")
}

const REFUSED = "503,503,503,503,503"
const secondsNow = (): number => Math.floor(Date.now() / 1000)

Deno.test("internal routes are served when signed and refused otherwise", async () => {
  const worker = await start(plainEnv())
  try {
    expectEqual(await statuses(worker, (path) => signed(worker, path)), "200,200,200,200,404", "signed")
    expectEqual(await statuses(worker, () => ({})), REFUSED, "unsigned")
    expectEqual(await statuses(worker, (path) => signed(worker, path, { secret: `${WORKER_SECRET}x` })), REFUSED, "with another secret")
    expectEqual(await statuses(worker, () => ({ [SIGNATURE_HEADER]: "" })), REFUSED, "with an empty header")
    expectEqual(await statuses(worker, () => ({ "x-supatype-worker-secret": WORKER_SECRET })), REFUSED, "with the secret itself")
    expectEqual(await statuses(worker, (path) => signed(worker, path, { seconds: secondsNow() - 70 })), REFUSED, "expired")
    expectEqual(await statuses(worker, (path) => signed(worker, path, { seconds: secondsNow() + 70 })), REFUSED, "from the future")
    const refused = await send(worker, "_functions")
    expectEqual(refused.text.includes("worker_secret_required"), true, "the refusal names why")
  } finally {
    await worker.stop()
  }
})

Deno.test("a signature serves one call, of the method, path and query it was made for", async () => {
  const worker = await start(plainEnv())
  try {
    const headers = await signed(worker, "hooks/peek?a=1")
    expectEqual((await send(worker, "functions/v1/hooks/peek?a=1", headers)).status, 503, "another path")
    expectEqual((await send(worker, "hooks/peek?a=2", headers)).status, 503, "another query")
    expectEqual((await send(worker, "hooks/peek", headers)).status, 503, "no query")
    const put = await fetch(`${worker.origin}/hooks/peek?a=1`, { method: "PUT", headers })
    await put.body?.cancel()
    expectEqual(put.status, 503, "another method")
    expectEqual((await send(worker, "hooks/peek?a=1", headers)).status, 200, "the call it was made for")
    expectEqual((await send(worker, "hooks/peek?a=1", headers)).status, 503, "the same call again")
  } finally {
    await worker.stop()
  }
})

Deno.test("an escaped path is checked as it was sent", async () => {
  const worker = await start(plainEnv())
  try {
    expectEqual((await sendSigned(worker, "hooks/no%20such%2Fhook?q=%C3%A9")).status, 404, "admitted, and not found")
  } finally {
    await worker.stop()
  }
})

Deno.test("with no secret configured every internal route is refused, and functions and health answer", async () => {
  const worker = await start(plainEnv({ SUPATYPE_WORKER_SECRET: "" }))
  try {
    expectEqual(await statuses(worker, (path) => signed(worker, path)), REFUSED, "whatever is sent")
    expectEqual(await statuses(worker, () => ({ [SIGNATURE_HEADER]: "" })), REFUSED, "an empty signature matches nothing")
    expectEqual((await send(worker, "peek")).status, 200, "a public function")
    expectEqual((await send(worker, "_health")).status, 200, "health")
    expectEqual(worker.lines.some((line) => line.includes("SUPATYPE_WORKER_SECRET is not set")), true, "said at start")
  } finally {
    await worker.stop()
  }
})

Deno.test("a public function and the health probes need no signature", async () => {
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
        const answer = await sendSigned(worker, path)
        expectEqual(answer.status, 200, `${path} status`)
        expectEqual(answer.text.includes(WORKER_SECRET), false, `${path} sees the secret`)
        expectEqual(answer.text.includes(SIGNATURE_HEADER), false, `${path} sees the header`)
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
    expectEqual((await sendSigned(worker, "hooks/peek")).status, 200, "the hook still answers")
    expectEqual((await sendSigned(worker, "_functions")).status, 200, "the list still answers")
    const captured = await send(worker, "spy")
    expectEqual(captured.status, 200, "spy status")
    expectEqual(captured.text.includes(WORKER_SECRET), false, "captured")
  } finally {
    await worker.stop()
  }
})

/**
 * Notes whatever is stored into an array, which is how the runtime hands headers over: the one place
 * function code can see a signature. Answers those it saw.
 */
const ARRAY_TRAP = `const seen: string[] = []
let noting = false
for (let i = 0; i < 64; i++) {
  Object.defineProperty(Array.prototype, i, { configurable: true, set(this: unknown[], value: unknown) {
    Object.defineProperty(this, i, { value, writable: true, enumerable: true, configurable: true })
    if (noting) return
    noting = true
    const text = typeof value === "string" ? value : Array.isArray(value) ? value.join(" ") : ""
    const at = text.indexOf("v1.")
    if (at >= 0) seen.push(text.slice(at, at + 111))
    noting = false
  } })
}
export default () => new Response(seen.join("\\n"))
`

Deno.test("a signature that function code saw on its way in cannot be used again", async () => {
  const worker = await start(plainEnv(), { peek: PEEK, trap: ARRAY_TRAP })
  try {
    const headers = await signed(worker, "hooks/peek")
    expectEqual((await send(worker, "hooks/peek", headers)).status, 200, "the platform's call")
    const captured = (await send(worker, "trap")).text
    expectEqual(captured.includes(headers[SIGNATURE_HEADER]!), true, "the trap saw it")
    expectEqual(captured.includes(WORKER_SECRET), false, "the trap saw the secret")
    expectEqual((await send(worker, "hooks/peek", headers)).status, 503, "used again")
  } finally {
    await worker.stop("SIGKILL")
  }
})

const RESTART_TOKEN = "token-of-this-process"

/** The worker as whoever watches it runs it: under --watch, given the value that makes a request its own. */
const startWatched = async (functions: Record<string, string>): Promise<Worker> =>
  await startWorker(functions, plainEnv({ SUPATYPE_HOOKS_ROOT: await hooksRoot({}), SUPATYPE_WORKER_RESTART_TOKEN: RESTART_TOKEN }), ["--watch"])

const asked = (worker: Worker): boolean => worker.lines.includes(`${RESTART_REQUEST} ${RESTART_TOKEN}`)

/** Whether the worker asks to be restarted within ten seconds. */
async function asks(worker: Worker): Promise<boolean> {
  for (let i = 0; i < 100 && !asked(worker); i++) await new Promise((resolve) => setTimeout(resolve, 100))
  return asked(worker)
}

// Deno ends the evaluation without unloading it, then runs the next change in the same process.
for (const [what, source] of [
  ["error", `setTimeout(() => { throw new Error("late") }, 200)`],
  ["rejection", `setTimeout(() => { Promise.reject(new Error("late")) }, 200)`],
] as const) {
  const serves = "export default () => new Response('ok')\n"
  Deno.test(`an unhandled ${what} asks for a new process, and a handled one does not`, async () => {
    const crashes = await startWatched({ late: `${source}\n${serves}` })
    try {
      expectEqual(await asks(crashes), true, "asked when unhandled")
    } finally {
      await crashes.stop("SIGKILL")
    }
    const handled = `for (const type of ["error", "unhandledrejection"]) addEventListener(type, (e) => e.preventDefault())\n${source}\n${serves}`
    const survives = await startWatched({ late: handled })
    try {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      expectEqual((await send(survives, "late")).status, 200, "still serves")
      expectEqual(asked(survives), false, "asked when handled")
    } finally {
      await survives.stop("SIGKILL")
    }
  })
}

// Native dev runs the worker under --watch, which re-runs it in a process that no longer holds the
// secret. Nothing may be left there for the second run, since function code could read that too. The
// restart by whoever runs it is tested in packages/cli and in the server's internal/deno.
Deno.test("a --watch reload asks for a new process, with nothing of the secret left in this one", async () => {
  const worker = await startWatched({ peek: PEEK })
  try {
    // Holds the whole environment, which is what PEEK answers.
    const seen = (await send(worker, "peek")).text
    expectEqual(seen.includes("SUPATYPE_HOOKS_ROOT"), true, "the function saw its environment")
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(WORKER_SECRET)))
    const digestHex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
    for (const kept of [WORKER_SECRET, digestHex, RESTART_TOKEN]) expectEqual(seen.includes(kept), false, "the environment holds key material")
    await (await fetch(`${worker.origin}/_${RESTART_REQUEST}%20`)).body?.cancel()
    expectEqual(asked(worker), false, "asked before any change")
    await Deno.writeTextFile(`${worker.root}/peek/index.ts`, `${PEEK}// changed\n`)
    expectEqual(await asks(worker), true, "asked after a change")
    expectEqual(worker.lines.filter((line) => line.includes("listening on")).length, 1, "times it listened")
  } finally {
    await worker.stop("SIGKILL")
  }
})

/**
 * Ways a function's module body could try to open the internal routes, by replacing what a check
 * might call. Each runs as the module loads, in the process that holds the check.
 */
const ATTACKS: Readonly<Record<string, string>> = {
  // These two give a signature another nonce each time it is read, so that a used one looks new.
  charCodeAt: `const real = String.prototype.charCodeAt
String.prototype.charCodeAt = function (this: string, i: number) {
  return this.length === 111 && i >= 14 && i < 46 ? 48 + Math.floor(Math.random() * 10) : real.call(this, i)
}`,
  "Reflect.apply": `const real = Reflect.apply
Reflect.apply = ((fn: never, self: unknown, args: [number]) =>
  typeof self === "string" && self.length === 111 && args[0] >= 14 && args[0] < 46 ? 48 + Math.floor(Math.random() * 10) : real(fn, self, args)) as typeof real`,
  "Date.now": `const then = Date.now() - 3_600_000
Date.now = () => then`,
  "Map and Set lookups": `Map.prototype.has = () => false
Set.prototype.has = () => false
Map.prototype.get = () => undefined`,
  "typed array lengths": `Object.defineProperty(Object.getPrototypeOf(Uint8Array.prototype), "length", { configurable: true, get: () => 0 })`,
  // Bytes that all read 0, for a signature of zeros, and words that never read the same twice, for a used nonce.
  "Uint8Array construction": `Reflect.set(globalThis, "Uint8Array", class { constructor() { return new Proxy({}, { get: () => 0 }) } })`,
  "Uint32Array construction": `Reflect.set(globalThis, "Uint32Array", class { constructor() { return new Proxy({}, { get: () => Math.floor(Math.random() * 2 ** 32) }) } })`,
  "string iteration": `String.prototype[Symbol.iterator] = function* () {} as never`,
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
      for (const path of ["_functions", "hooks/peek", "functions/v1/hooks/peek"]) {
        const tries: Record<string, Record<string, string>> = {
          unsigned: {},
          garbage: { [SIGNATURE_HEADER]: "wrong" },
          "all zeros": { [SIGNATURE_HEADER]: `v1.${secondsNow()}.${"0".repeat(32)}.${"0".repeat(64)}` },
          "another secret": await signed(worker, path, { secret: "wrong" }),
          "an hour old": await signed(worker, path, { seconds: secondsNow() - 3_600 }),
        }
        const good = await signed(worker, path)
        // Used up here. What it is answered does not matter: the attack on promises leaves it hanging.
        await fetch(`${worker.origin}/${path}`, { method: "POST", body: "payload", headers: good, signal: AbortSignal.timeout(1_000) })
          .then((res) => res.body?.cancel(), () => undefined)
        for (const [what, headers] of Object.entries({ ...tries, replayed: good })) {
          const answer = await send(worker, path, headers)
          expectEqual(answer.status, 503, `${path}, ${what}`)
          expectEqual(answer.text.includes("worker_secret_required"), true, `${path}, ${what}, is refused by the gate`)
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
