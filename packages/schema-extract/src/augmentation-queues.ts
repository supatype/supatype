import { isArrayOf, isJsonObject, isShape, isString, type Guard } from "@supatype/shared"
import { clientKey, fieldsTsType, isMessageField } from "./augmentation-message-shape.js"
import { snakeName } from "./messaging-declaration.js"
import type { MessageFieldAst } from "./schema-ast-v2.js"

/** What the generated `SupatypeQueues` entry needs of a declared queue. */
interface DeclaredQueue {
  name: string
  message: MessageFieldAst[]
}

const isDeclaredQueue: Guard<DeclaredQueue> = (value): value is DeclaredQueue =>
  isShape({ name: isString, message: isArrayOf(isMessageField) })(value)

function queueEntry(queue: DeclaredQueue): string[] {
  return [
    `    ${clientKey(queue.name)}: {`,
    `      name: ${JSON.stringify(snakeName(queue.name))}`,
    `      message: ${fieldsTsType(queue.message)}`,
    "    }",
  ]
}

/**
 * The `SupatypeQueues` entries, one per declared queue and keyed by its camelCase name, which is
 * what types `client.queues.<name>`. Nothing is emitted when the schema declares no queue, which
 * leaves `client.queues` taking any name with `unknown` messages.
 */
export function queueLines(ast: unknown): string[] {
  const declared = isJsonObject(ast) && Array.isArray(ast["queues"]) ? ast["queues"] : []
  const queues = declared.filter(isDeclaredQueue)
  if (queues.length === 0) return []
  return ["  interface SupatypeQueues {", ...queues.flatMap(queueEntry), "  }"]
}
