/**
 * How a worker run under `deno run --watch` is started again as a new process.
 *
 * A reload evaluates the worker a second time in the same process, where its secret has been taken
 * out of the environment (internal-gate.ts). Nothing may be left there for the second evaluation to
 * find, since function code could read it too, so a reload needs a new process. The worker cannot
 * end its own: Deno's watcher outlives `Deno.exit` and waits for the next change. So whoever runs it
 * does, when the worker asks: the server (internal/deno/manager.go) and `supatype functions serve`
 * (run-until-stopped.ts).
 *
 * What asks is a line of its own on stdout: {@link RESTART_REQUEST}, a space, and a random value made
 * for this one process, which arrives in {@link TOKEN_ENV} and is taken out of the environment before
 * any function is imported. Without the value the text could be printed by a function, or by a log
 * line that quotes a caller's path. It is the first evaluation that asks, as it is unloaded, because
 * only its closure still holds the value.
 */
import process from "node:process"
import { runtime } from "./runtime.ts"

export const RESTART_REQUEST = "supatype:restart-worker"
const TOKEN_ENV = "SUPATYPE_WORKER_RESTART_TOKEN"
const CRASHES = ["error", "unhandledrejection"]

/** Whether nothing handled `event`, so that Deno ends this evaluation for it without unloading it. */
function ends(event: Event): boolean {
  if (event.defaultPrevented) return false
  return event.type !== "unhandledrejection" || process.listenerCount("unhandledRejection") === 0
}

/**
 * Takes the value out of the environment and asks for a new process when this evaluation ends. Call it
 * before any function is imported, and what it returns once they are: that puts the check for a crash
 * behind the listeners functions added, so it sees whether one of them handled the error.
 */
export function askForRestartAtEnd(): () => void {
  const token = runtime.env.get(TOKEN_ENV) ?? ""
  runtime.env.delete(TOKEN_ENV)
  if (token === "") return () => undefined
  // Begins with a line break, since a function may have written half a line.
  const line = new TextEncoder().encode(`\n${RESTART_REQUEST} ${token}\n`)
  const ask = (): void => void runtime.writeStdout(line)
  const onCrash = (event: Event): void => {
    if (ends(event)) ask()
  }
  const listenLast = (): void => {
    for (const type of CRASHES) {
      removeEventListener(type, onCrash)
      addEventListener(type, onCrash)
    }
  }
  addEventListener("unload", ask)
  listenLast()
  return listenLast
}
