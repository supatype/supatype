import type { FunctionContext } from "./invocation.ts"

/** A function's exported handler. */
export type Handler = (req: Request, ctx: FunctionContext) => Response | Promise<Response>

/**
 * A function's exported handler. A boundary: what can be checked is that it is a function; what it
 * takes and returns is the function author's contract with the worker, which only calling it tests.
 */
export function isHandler(value: unknown): value is Handler {
  return typeof value === "function"
}

/** The module's `default` export, else its `handler` export. */
export function exportedHandler(mod: unknown): unknown {
  if (typeof mod !== "object" || mod === null) return undefined
  const fallback = "handler" in mod ? mod.handler : undefined
  return ("default" in mod ? mod.default : undefined) ?? fallback
}

/** What a module that exports no handler says, as `Function "x" failed to load: ...` goes on to. */
export const NO_HANDLER_MESSAGE = 'it has neither a default export nor a named "handler" export'

/** The handler `mod` exports; throws NO_HANDLER_MESSAGE when it exports none. */
export function requireHandler(mod: unknown): Handler {
  const handler = exportedHandler(mod)
  if (!isHandler(handler)) throw new Error(NO_HANDLER_MESSAGE)
  return handler
}
