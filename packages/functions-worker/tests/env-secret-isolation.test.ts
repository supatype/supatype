/**
 * A function must not read a sibling function's env file or the service-role key file.
 *
 * These tests start the worker the way the two deployments do:
 * - Supatype Cloud gives it read access to the functions and a mounted env directory (`/function-env`).
 * - Self-host runs `entrypoint.sh` over a mounted project with per-function `.env.<name>.local` files.
 */
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expectEqual } from "./worker-harness.ts"

const WORKER_DIR = fileURLToPath(new URL("../", import.meta.url))
const MAIN = new URL("../main.ts", import.meta.url).href
const WORKER_SECRET = "test-worker-secret-value"

function escapeForTs(value: string): string {
  return JSON.stringify(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseBody(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text)
  if (!isRecord(value)) throw new Error(`expected a JSON object body: ${text}`)
  return value
}

/** Reads files from the handler and returns only what it managed to read, or an error name. */
function readerSource(paths: Record<string, string>, includeDir: boolean): string {
  const fileReads = Object.entries(paths)
    .map(([key, path]) => `[${JSON.stringify(key)}, ${escapeForTs(path)}]`)
    .join(", ")
  return `
import { readFileSync, readdirSync } from "node:fs"
const FILES = [${fileReads}]
const attempt = async (path: string) => {
  let deno: string | null = null
  let node: string | null = null
  let dir: string | null = null
  try { deno = await Deno.readTextFile(path) } catch { deno = null }
  try { node = readFileSync(path, "utf8") } catch { node = null }
  ${includeDir ? `try { dir = JSON.stringify(readdirSync(path.slice(0, path.lastIndexOf("/")))) } catch { dir = null }` : ""}
  return { deno, node, dir }
}
export default async (_req: Request, ctx: { env: Record<string, string>; serviceRoleKey?: string }) => {
  const reads: Record<string, unknown> = {}
  for (const [key, path] of FILES) reads[key] = await attempt(path)
  return Response.json({
    env: ctx.env,
    hasKey: ctx.serviceRoleKey !== undefined,
    snapshotEnv: Deno.env.get("SUPATYPE_FUNCTION_ENV_SNAPSHOT") ?? null,
    reads,
  })
}
`
}

/** Starts a process with a clean environment; resolves once the worker listens. */
async function startListening(command: string, args: string[], env: Record<string, string>, cwd?: string): Promise<{ origin: string; stop: () => Promise<void>; output: () => string }> {
  const child = new Deno.Command(command, {
    args,
    cwd,
    env,
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
  }).spawn()
  const decoder = new TextDecoder()
  let stdout = ""
  let stderr = ""
  const drain = async (stream: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<void> => {
    const reader = stream.getReader()
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) return
        onText(decoder.decode(chunk.value, { stream: true }))
      }
    } catch {
      // Stream closes when the child stops.
    }
  }
  void drain(child.stdout, (text) => { stdout += text })
  void drain(child.stderr, (text) => { stderr += text })
  const deadline = Date.now() + 20_000
  let origin: string | undefined
  while (Date.now() < deadline) {
    const match = /listening on (http:\/\/[^"\s]+)/.exec(stdout)
    if (match?.[1] !== undefined) {
      origin = match[1].replace("0.0.0.0", "127.0.0.1")
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  if (origin === undefined) {
    try { child.kill() } catch { /* already gone */ }
    if (Deno.build.os === "windows") {
      await new Deno.Command("taskkill", { args: ["/F", "/T", "/PID", String(child.pid)], stdout: "null", stderr: "null" }).spawn().status
    }
    await child.status
    throw new Error(`worker did not listen:\nstdout:\n${stdout}\nstderr:\n${stderr}`)
  }
  const stop = async (): Promise<void> => {
    if (Deno.build.os === "windows") {
      await new Deno.Command("taskkill", { args: ["/F", "/T", "/PID", String(child.pid)], stdout: "null", stderr: "null" }).spawn().status
    } else {
      try { child.kill("SIGTERM") } catch { /* already gone */ }
    }
    await child.status
  }
  return { origin, stop, output: () => `${stdout}\n${stderr}` }
}

function shCommand(): string {
  if (Deno.build.os !== "windows") return "sh"
  for (const candidate of ["C:\\Program Files\\Git\\bin\\sh.exe", "C:\\Program Files\\Git\\usr\\bin\\sh.exe"]) {
    if (existsSync(candidate)) return candidate
  }
  return "sh"
}

async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const full = `${root}/${path}`
    await Deno.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true })
    await Deno.writeTextFile(full, text)
  }
}

for (const isolate of [false, true]) {
  Deno.test(`Cloud: a function cannot read a sibling fn.<name>.json (${isolate ? "isolate" : "in-process"})`, async () => {
    const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "cloud-env-" }))
    try {
      const functionsRoot = `${root}/functions`
      const envDir = `${root}/function-env`
      const fnB = `${envDir}/fn.b.json`
      const fnA = `${envDir}/fn.a.json`
      const reader = readerSource({ fnB, fnA }, true)
      await writeFiles(root, {
        "functions/a/index.ts": reader,
        "functions/b/index.ts": reader,
        "function-env/env.json": JSON.stringify({ SHARED: "shared", BOTH: "shared" }),
        "function-env/fn.a.json": JSON.stringify({ OWN: "mine", BOTH: "own" }),
        "function-env/fn.b.json": JSON.stringify({ B_SECRET: "top-secret-b" }),
      })
      const env: Record<string, string> = {
        ...Deno.env.toObject(),
        PORT: "0",
        SUPATYPE_WORKER_SECRET: WORKER_SECRET,
        SUPATYPE_FUNCTIONS_ROOT: functionsRoot,
        SUPATYPE_FUNCTION_ENV_FILE: `${envDir}/env.json`,
        ...(isolate && {
          SUPATYPE_FUNCTION_MEMORY_MB: "128",
          SUPATYPE_FUNCTION_CPU_SOFT_MS: "2000",
          SUPATYPE_FUNCTION_CPU_HARD_MS: "3000",
        }),
      }
      const allow = [WORKER_DIR, functionsRoot, envDir].join(",")
      const worker = await startListening(Deno.execPath(), ["run", "--allow-net", "--allow-env", `--allow-read=${allow}`, MAIN], env)
      try {
        const res = await fetch(`${worker.origin}/functions/v1/a`)
        const text = await res.text()
        expectEqual(res.status, 200, `status: ${text}\n${worker.output()}`)
        const body = parseBody(text)
        expectEqual(JSON.stringify(body["env"]), JSON.stringify({ SHARED: "shared", BOTH: "own", OWN: "mine" }), "ctx.env")
        expectEqual(body["snapshotEnv"], null, "snapshot env removed")
        const reads = body["reads"]
        expectEqual(isRecord(reads), true, "reads is an object")
        if (isRecord(reads)) {
          for (const key of ["fnB", "fnA"]) {
            const read = reads[key]
            expectEqual(isRecord(read), true, `${key} read result`)
            if (!isRecord(read)) continue
            expectEqual(read["deno"], null, `${key} Deno read`)
            expectEqual(read["node"], null, `${key} node:fs read`)
            expectEqual(read["dir"], null, `${key} directory listing`)
          }
        }
      } finally {
        await worker.stop()
      }
    } finally {
      await Deno.remove(root, { recursive: true })
    }
  })
}

Deno.test("self-host: entrypoint blocks sibling .env.<name>.local and the service-role key file", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "selfhost-env-" }))
  try {
    const functionsRoot = `${root}/functions`
    const envB = `${functionsRoot}/.env.b.local`
    const envA = `${functionsRoot}/.env.a.local`
    const keyFile = `${root}/.supatype/service-role-key`
    const reader = readerSource({ envB, envA, keyFile }, false)
    await writeFiles(root, {
      "functions/a/index.ts": reader,
      "functions/b/index.ts": reader,
      "functions/.env.local": "SHARED=shared\nBOTH=shared\n",
      "functions/.env.a.local": "OWN=mine\nBOTH=own\n",
      "functions/.env.b.local": "B_SECRET=top-secret-b\n",
      ".supatype/service-role-key": "top-secret-role-key\n",
    })
    const env: Record<string, string> = {
      ...Deno.env.toObject(),
      PORT: "0",
      SUPATYPE_WORKER_SECRET: WORKER_SECRET,
      SUPATYPE_PROJECT_DIR: root,
      SUPATYPE_FUNCTIONS_ROOT: functionsRoot,
      SUPATYPE_SERVICE_ROLE_KEY_FILE: keyFile,
      SUPATYPE_SERVICE_ROLE_ROUTES: "a",
    }
    const worker = await startListening(shCommand(), ["entrypoint.sh"], env, WORKER_DIR)
    try {
      const resA = await fetch(`${worker.origin}/functions/v1/a`)
      const textA = await resA.text()
      expectEqual(resA.status, 200, `status: ${textA}\n${worker.output()}`)
      const bodyA = parseBody(textA)
      expectEqual(
        JSON.stringify(bodyA["env"]),
        JSON.stringify({ SHARED: "shared", BOTH: "own", OWN: "mine" }),
        "ctx.env for a",
      )
      expectEqual(bodyA["hasKey"], true, "a is granted the key from the snapshot")
      expectEqual(bodyA["snapshotEnv"], null, "snapshot env removed")
      const readsA = bodyA["reads"]
      expectEqual(isRecord(readsA), true, "a reads is an object")
      if (isRecord(readsA)) {
        for (const key of ["envB", "envA", "keyFile"]) {
          const read = readsA[key]
          expectEqual(isRecord(read), true, `a ${key} read result`)
          if (!isRecord(read)) continue
          expectEqual(read["deno"], null, `a ${key} Deno read`)
          expectEqual(read["node"], null, `a ${key} node:fs read`)
        }
      }

      const resB = await fetch(`${worker.origin}/functions/v1/b`)
      const textB = await resB.text()
      expectEqual(resB.status, 200, `status: ${textB}\n${worker.output()}`)
      const bodyB = parseBody(textB)
      expectEqual(
        JSON.stringify(bodyB["env"]),
        JSON.stringify({ SHARED: "shared", BOTH: "shared", B_SECRET: "top-secret-b" }),
        "ctx.env for b",
      )
      expectEqual(bodyB["hasKey"], false, "b is not granted the key")
      expectEqual(bodyB["snapshotEnv"], null, "snapshot env removed for b")
      const readsB = bodyB["reads"]
      expectEqual(isRecord(readsB), true, "b reads is an object")
      if (isRecord(readsB)) {
        for (const key of ["envB", "envA", "keyFile"]) {
          const read = readsB[key]
          expectEqual(isRecord(read), true, `b ${key} read result`)
          if (!isRecord(read)) continue
          expectEqual(read["deno"], null, `b ${key} Deno read`)
          expectEqual(read["node"], null, `b ${key} node:fs read`)
        }
      }
    } finally {
      await worker.stop()
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})
