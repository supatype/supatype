/** The worker for tests, started as the image starts it: by entrypoint.sh, with the flags that passes. */
import { WORKER_SECRET } from "./worker-harness.ts"

const WORKER_DIR = new URL("../", import.meta.url)

export interface Entrypoint {
  origin: string
  stop: () => Promise<void>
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

/**
 * Starts the image's command over the functions in `functionsRoot`, with `env` over this process's own.
 * `clearEnv` starts it with `env` alone, for a test that leaves out a name the run itself set.
 */
export async function startEntrypoint(functionsRoot: string, env: Record<string, string> = {}, { clearEnv = false } = {}): Promise<Entrypoint> {
  const child = new Deno.Command("sh", {
    args: ["entrypoint.sh"],
    cwd: WORKER_DIR,
    clearEnv,
    env: {
      PORT: "0",
      SUPATYPE_WORKER_SECRET: WORKER_SECRET,
      SUPATYPE_FUNCTIONS_ROOT: functionsRoot,
      ...env,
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
