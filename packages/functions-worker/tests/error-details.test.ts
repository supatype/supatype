/**
 * What a caller is told when a function fails, through the real worker: a general message and the
 * request's id, unless the worker was started for local development.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { isolateEnv, plainEnv } from "./isolate-helpers.ts"
import { envNameAllowed } from "../env-allowlist.ts"
import { expectEqual, startWorker, type Worker } from "./worker-harness.ts"

const SETTING = "SUPATYPE_FUNCTIONS_ERROR_DETAILS"

const FUNCTIONS = {
  fails: 'export default () => { throw new Error("detail-in-call") }\n',
  broken: 'throw new Error("detail-at-import")\n',
  own: 'export default () => Response.json({ message: "detail-of-own" }, { status: 500 })\n',
  streams: `export default () => new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode("first;"))
      await new Promise((resolve) => setTimeout(resolve, 50))
      controller.error(new Error("detail-in-stream"))
    },
  }))\n`,
}

const FAILURES = [
  { name: "fails", error: "function_error", detail: "detail-in-call" },
  { name: "broken", error: "function_load_failed", detail: "detail-at-import" },
]

const MODES = [["in process", plainEnv], ["in an isolate", isolateEnv]] as const

/** The environment of a worker given no setting, whatever the shell that runs the tests holds. */
function unset(env: Record<string, string>): Record<string, string> {
  const { [SETTING]: _dropped, ...rest } = env
  return rest
}

async function call(worker: Worker, name: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${worker.origin}/functions/v1/${name}`)
  const body: unknown = await res.json()
  if (!isRecord(body)) throw new Error(`${name}: unexpected body ${JSON.stringify(body)}`)
  return { status: res.status, body }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** A log line's `message`: what `functions logs` and Studio show of it. */
function messageOf(line: string): string {
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) ? String(parsed.message) : ""
  } catch {
    return ""
  }
}

/** Whether a log message holds both `requestId` and `detail`, waiting up to a second for one. */
async function logged(worker: Worker, requestId: string, detail: string): Promise<boolean> {
  for (let tries = 0; tries < 40; tries++) {
    if (worker.lines.map(messageOf).some((text) => text.includes(requestId) && text.includes(detail))) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

/** Asserts that `name` answers without its error's text, and that the log has it under the id sent. */
async function expectGeneral(worker: Worker, { name, error, detail }: (typeof FAILURES)[number]): Promise<void> {
  const { status, body } = await call(worker, name)
  expectEqual(status, 500, `${name} status`)
  expectEqual(body.error, error, `${name} error`)
  expectEqual(Object.keys(body).sort().join(), "error,message,request_id", `${name} keys`)
  expectEqual(JSON.stringify(body).includes(detail), false, `${name} answered ${JSON.stringify(body)}`)
  expectEqual(await logged(worker, String(body.request_id), detail), true, `${name}: ${detail} logged under the id`)
}

for (const [mode, env] of MODES) {
  Deno.test(`a worker given no setting keeps an error's text to its log ${mode}`, async () => {
    const worker = await startWorker(FUNCTIONS, unset(env()))
    try {
      for (const failure of FAILURES) await expectGeneral(worker, failure)
      const first = await call(worker, "fails")
      const second = await call(worker, "fails")
      expectEqual(first.body.request_id === second.body.request_id, false, "one id per request")
    } finally {
      await worker.stop()
    }
  })

  Deno.test(`a worker started for local development answers with the error's text ${mode}`, async () => {
    const worker = await startWorker(FUNCTIONS, env({ [SETTING]: "true" }))
    try {
      for (const { name, error, detail } of FAILURES) {
        const { status, body } = await call(worker, name)
        expectEqual(status, 500, `${name} status`)
        expectEqual(Object.keys(body).sort().join(), "error,message", `${name} keys`)
        expectEqual(body.error, error, `${name} error`)
        expectEqual(String(body.message).includes(detail), true, `${name} answered ${JSON.stringify(body)}`)
      }
    } finally {
      await worker.stop()
    }
  })

  Deno.test(`a function's own answer and a cut stream are as they were ${mode}`, async () => {
    const worker = await startWorker(FUNCTIONS, unset(env()))
    try {
      expectEqual(JSON.stringify((await call(worker, "own")).body), '{"message":"detail-of-own"}', "own answer")
      const res = await fetch(`${worker.origin}/functions/v1/streams`)
      const text = await res.text().catch(() => "")
      expectEqual(text.includes("detail-in-stream"), false, `the stream sent ${JSON.stringify(text)}`)
    } finally {
      await worker.stop()
    }
  })

  Deno.test(`neither function code nor the env file turns details on ${mode}`, async () => {
    const worker = await startWorker({
      // Loaded, or first called, before the function that fails.
      aaa: `Deno.env.set("${SETTING}", "true")\nexport default () => new Response("set")\n`,
      fails: `Deno.env.set("${SETTING}", "true")\nexport default () => { throw new Error("detail-in-call") }\n`,
      "./.env.local": `${SETTING}=true\n`
    }, unset(env()))
    try {
      await (await fetch(`${worker.origin}/functions/v1/aaa`)).text()
      for (let time = 0; time < 2; time++) await expectGeneral(worker, FAILURES[0]!)
    } finally {
      await worker.stop()
    }
  })
}

Deno.test("the module native dev's entry imports first turns details on, and only at start", async () => {
  const local = new URL("../local-development.ts", import.meta.url).href
  const late = `await import("${local}")\nexport default () => { throw new Error("detail-in-call") }\n`
  const deployed = await startWorker({ fails: late }, unset(plainEnv()))
  try {
    await expectGeneral(deployed, FAILURES[0]!)
  } finally {
    await deployed.stop()
  }
  const dir = await Deno.makeTempDir({ prefix: "worker-entry-" })
  const entry = `${dir}/entry.ts`
  const main = new URL("../main.ts", import.meta.url).href
  await Deno.writeTextFile(entry, `import "${local}"\nimport "${main}"\n`)
  const dev = await startWorker(FUNCTIONS, unset(plainEnv()), [], { entry })
  try {
    expectEqual((await call(dev, "fails")).body.message, "detail-in-call", "message")
  } finally {
    await dev.stop()
    await Deno.remove(dir, { recursive: true })
  }
})

// `functions serve` without a worker secret reloads in the same process, after the scrub.
Deno.test("the setting survives the scrub, so a reload in local development reads it again", () => {
  expectEqual(envNameAllowed(SETTING), true, SETTING)
})

Deno.test("an unknown name's 404 lists the project's functions only in local development", async () => {
  const functions = { hello: 'export default () => new Response("hello ok")\n', greet: 'export default () => new Response("greet ok")\n' }
  const deployed = await startWorker(functions, unset(plainEnv()))
  try {
    for (const path of ["nope", ""]) {
      const { status, body } = await call(deployed, path)
      expectEqual(status, 404, `"${path}" status`)
      expectEqual(body.error, "not_found", `"${path}" error`)
      expectEqual(Object.keys(body).sort().join(), "error,message", `"${path}" keys`)
      expectEqual(/hello|greet/.test(String(body.message)), false, `"${path}" answered ${JSON.stringify(body)}`)
    }
  } finally {
    await deployed.stop()
  }
  const local = await startWorker(functions, plainEnv({ [SETTING]: "true" }))
  try {
    expectEqual(JSON.stringify((await call(local, "nope")).body.available), '["greet","hello"]', "local list")
  } finally {
    await local.stop()
  }
})
