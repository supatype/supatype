/**
 * A queue's `handler.function` must be an edge function in the project's functions folder, the same
 * check a timed job's function gets (`schedules-config.ts`): a missing one would fail on every batch,
 * in a push that reported success.
 */
import type { ExtractedQueueAst } from "@supatype/schema-extract/schema-ast-v2"
import { missingFunctionLines } from "./schedules-config.js"

/** Lines naming each queue whose handler function is not there. Empty when every one resolves. */
export function validateQueueHandlers(
  queues: readonly ExtractedQueueAst[] | undefined,
  functionsDirs: readonly string[],
  cwd: string,
): string[] {
  const references = (queues ?? []).flatMap(({ name, handler }) =>
    handler === undefined ? [] : [{ subject: `Queue "${name}" handler.function`, target: handler.function }],
  )
  return missingFunctionLines(references, functionsDirs, cwd)
}
