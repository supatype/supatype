/**
 * The real worker for tests: main.ts started as the image starts it, over a functions root holding
 * the functions a test gives it. Outside the image's COPY of `*.ts`, so it never ships.
 */

const MAIN = new URL("../main.ts", import.meta.url).href

/** The secret every test worker is given unless its `env` sets SUPATYPE_WORKER_SECRET itself. */
export const WORKER_SECRET = "test-worker-secret-value"
/** What the gateway sends on a call only the platform may make. */
export const PLATFORM_HEADERS = { "x-supatype-worker-secret": WORKER_SECRET }

export interface Worker {
  readonly origin: string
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

/** Starts the worker on a free port with `env` (the whole environment) over `functions`; `flags` go to `deno run`. */
export async function startWorker(functions: Record<string, string>, env: Record<string, string>, flags: string[] = []): Promise<Worker> {
  const root = await functionsRoot(functions)
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-net", "--allow-env", "--allow-read", ...flags, MAIN],
    env: { SUPATYPE_WORKER_SECRET: WORKER_SECRET, ...env, PORT: "0", SUPATYPE_FUNCTIONS_ROOT: root },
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
    await Deno.remove(root, { recursive: true })
  }
  try {
    return { origin: await watchStdout(child.stdout, lines), lines, stop }
  } catch (err) {
    await stop()
    throw err
  }
}

export function expectEqual(actual: unknown, expected: unknown, what: string): void {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}
