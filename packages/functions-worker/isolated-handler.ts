import type { Handler } from "./handler-module.ts"
import { LoadFailedError, WorkerLimitError } from "./function-isolate.ts"
import type { IsolatePool } from "./isolate-pool.ts"
import { log } from "./logging.ts"
import { errorText, jsonError, loadFailure, publicErrorText, withRequestId, type FailureAnswer } from "./responses.ts"

/** The status Supabase's platform answers a call it stopped for a resource limit with. */
export const WORKER_LIMIT_STATUS = 546

/** What a stopped call answers: `WORKER_LIMIT` with the limit that was passed, `memory` or `cpu`. */
function workerLimitResponse(err: WorkerLimitError, fn: string): Response {
  const limit = err.reason === "memory" ? "memory" : "CPU time"
  const message = `Function "${fn}" was stopped for using too much ${limit}`
  return jsonError("WORKER_LIMIT", message, WORKER_LIMIT_STATUS, { code: "worker_limit", reason: err.reason })
}

/**
 * The route's handler when its function runs in an isolate: the call goes to the function's isolate,
 * and an isolate stopped for a limit, or one that could not load the module, answers as a handler
 * that returned that answer. The module is loaded on the first call, so a broken one costs that
 * route a 500, as it always has, and no other route anything.
 */
export function isolatedHandler(pool: IsolatePool, key: string, routeName: string, failed: FailureAnswer): Handler {
  return async (req, ctx) => {
    try {
      return await pool.fetch(key, req, ctx)
    } catch (err) {
      if (err instanceof WorkerLimitError) return workerLimitResponse(err, routeName)
      if (!(err instanceof LoadFailedError)) throw err
      const requestId = ctx.executionId
      const logged = withRequestId(loadFailure(routeName, errorText(err)), requestId)
      log("error", logged, { function: routeName, request_id: requestId })
      return failed("function_load_failed", loadFailure(routeName, publicErrorText(err)), requestId)
    }
  }
}
