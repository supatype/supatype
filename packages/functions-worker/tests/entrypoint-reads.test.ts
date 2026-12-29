/**
 * What function code can read when the worker is started as the image starts it (entrypoint.sh)
 * over a project mounted whole, as the self-host stack mounts it.
 */
import { expectEqual, platformFetch, WORKER_SECRET } from "./worker-harness.ts"

const WORKER_DIR = new URL("../", import.meta.url)

/** Credentials the CLI writes, and env files: none may be read by function code. */
const SECRET_FILES = [
  ".env",
  ".env.local",
  ".env.backup",
  ".supatype/service-role-key",
  ".supatype/link.json",
  ".supatype/cloud.json",
  ".supatype/branch.json",
  ".supatype/environment.json",
  ".supatype/self-host/s3.json",
  ".supatype/kafka/ca.key",
  ".supatype/functions-serve-key-other",
]

/** Files the worker or function code has a reason to read. */
const OPEN_FILES = [".supatype/service-role-routes", "lib/asset.txt", "functions/.env.local"]

/**
 * Reads the path named in `?path=`, by file read and by each kind of import, and says how each went.
 * A path from the root is taken as it is, any other from the project.
 */
const READER = `const outcome = (e: Error) => /Requires read access|"text" is not a valid module type/.test(e.message) ? "denied" : e.name
export default async (req: Request): Promise<Response> => {
  const path = new URL(req.url).searchParams.get("path") ?? ""
  const spec = path.startsWith("/") ? "file://" + path : new URL("../../" + path, import.meta.url).href
  const read = await Deno.readTextFile(new URL(spec)).then(() => "read", outcome)
  // Text first: a file that fails to load as one kind of module fails as every other after that.
  const text = await import(spec, { with: { type: "text" } }).then(() => "read", outcome)
  const json = await import(spec, { with: { type: "json" } }).then(() => "read", outcome)
  const code = await import(spec).then(() => "read", outcome)
  return new Response(JSON.stringify({ read, text, json, code }))
}`

/** A function that imports a module above the functions root, which reads a file beside itself. */
const USES_LIB = `import { asset } from "../../lib/x.ts"
export default async (): Promise<Response> => new Response(await asset())`

const LIB = `export const asset = (): Promise<string> => Deno.readTextFile(new URL("./asset.txt", import.meta.url))`

async function write(root: string, path: string, text: string): Promise<void> {
  const file = `${root}/${path}`
  await Deno.mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true })
  await Deno.writeTextFile(file, text)
}

/** A project with its secrets, a function reading them, and links that lead to them. */
async function project(): Promise<string> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "reads-test-" }))
  for (const path of SECRET_FILES) await write(root, path, `{"secret":"${path}"}`)
  for (const path of OPEN_FILES) await write(root, path, "{}")
  await write(root, "functions/reader/index.ts", READER)
  await write(root, "functions/uses-lib/index.ts", USES_LIB)
  await write(root, "lib/x.ts", LIB)
  await Deno.symlink(`${root}/.env`, `${root}/functions/env-link`, { type: "file" })
  await Deno.symlink(root, `${root}/functions/project-link`, { type: "dir" })
  await Deno.mkdir(`${root}/node_modules/@acme`, { recursive: true })
  await Deno.symlink(root, `${root}/node_modules/@acme/self`, { type: "dir" })
  return root
}

/** The address the worker listens on, read from its first lines of output. */
async function listeningOn(stdout: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stdout.getReader()
  const decoder = new TextDecoder()
  let text = ""
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    text += decoder.decode(chunk.value, { stream: true })
    const found = /listening on (http:\/\/[^"\s]+)/.exec(text)
    if (found?.[1] !== undefined) {
      reader.releaseLock()
      return found[1].replace("0.0.0.0", "127.0.0.1")
    }
  }
  throw new Error(`worker exited before listening:\n${text}`)
}

/** Starts the image's command over the project at `root`, mounted whole unless `whole` is false. */
async function startEntrypoint(root: string, whole = true): Promise<{ origin: string; stop: () => Promise<void> }> {
  const child = new Deno.Command("sh", {
    args: ["entrypoint.sh"],
    cwd: WORKER_DIR,
    env: {
      PORT: "0",
      SUPATYPE_WORKER_SECRET: WORKER_SECRET,
      ...(whole && { SUPATYPE_PROJECT_DIR: root }),
      SUPATYPE_FUNCTIONS_ROOT: `${root}/functions`,
      SUPATYPE_SERVICE_ROLE_ROUTES_FILE: `${root}/.supatype/service-role-routes`,
    },
    stdout: "piped",
  }).spawn()
  const origin = await listeningOn(child.stdout)
  const stop = async (): Promise<void> => {
    // The shell on Windows starts Deno beside itself rather than becoming it, so killing it alone leaves Deno.
    if (Deno.build.os === "windows") {
      await new Deno.Command("taskkill", { args: ["/F", "/T", "/PID", String(child.pid)], stdout: "null", stderr: "null" }).spawn().status
    } else child.kill()
    await child.status
    await child.stdout.cancel()
  }
  return { origin, stop }
}

async function call(origin: string, route: string): Promise<string> {
  const res = await platformFetch(`${origin}/functions/v1/${route}`)
  return await res.text()
}

Deno.test("function code reads the project but not its secrets", async (t) => {
  const root = await project()
  const worker = await startEntrypoint(root)
  const attempt = (path: string) => call(worker.origin, `reader?path=${encodeURIComponent(path)}`)
  const refused = JSON.stringify({ read: "denied", text: "denied", json: "denied", code: "denied" })
  try {
    await t.step("a module above the functions root imports and reads its own file", async () => {
      expectEqual(await call(worker.origin, "uses-lib"), "{}", "uses-lib")
    })
    await t.step("each secret file is refused", async () => {
      for (const path of SECRET_FILES) expectEqual(await attempt(path), refused, path)
    })
    await t.step("a link to a secret, or to a directory holding one, is refused", async () => {
      for (const path of ["functions/env-link", "functions/project-link/.env", "node_modules/@acme/self/.env"]) {
        expectEqual(await attempt(path), refused, path)
      }
    })
    await t.step("a secret replaced by rename is still refused", async () => {
      await write(root, ".env.new", "{}")
      await Deno.rename(`${root}/.env.new`, `${root}/.env`)
      expectEqual(await attempt(".env"), refused, ".env after rename")
    })
    await t.step("what the worker and functions need stays readable", async () => {
      for (const path of OPEN_FILES) {
        expectEqual((await attempt(path)).includes(`"read":"read"`), true, path)
      }
    })
  } finally {
    await worker.stop()
    await Deno.remove(root, { recursive: true })
  }
})

/**
 * Where Linux shows a process's first environment, which holds the worker secret however soon it is
 * deleted from `Deno.env`, and the whole filesystem under another name. The import of a file is not
 * checked as a read of it is: a text import read these until /proc was denied.
 */
const PROCESS_FILES = [
  "/proc/self/environ",
  "/proc/1/environ",
  "/proc/thread-self/environ",
  "//proc/self/environ",
  "/sys/kernel/notes",
]

for (const whole of [true, false]) {
  Deno.test({
    name: `function code cannot import the worker's first environment, project mounted ${whole ? "whole" : "in parts"}`,
    ignore: Deno.build.os !== "linux",
    fn: async () => {
      const root = await project()
      await Deno.symlink("/proc", `${root}/lib/processes`, { type: "dir" })
      const worker = await startEntrypoint(root, whole)
      try {
        const paths = whole ? [...PROCESS_FILES, `/proc/self/root${root}/.env`, "lib/processes/self/environ"] : PROCESS_FILES
        for (const path of paths) {
          const answer = await call(worker.origin, `reader?path=${encodeURIComponent(path)}`)
          expectEqual(answer.includes(`"read"`) && !answer.includes(`:"read"`), true, `${path} answered ${answer}`)
        }
      } finally {
        await worker.stop()
        await Deno.remove(root, { recursive: true })
      }
    },
  })
}
