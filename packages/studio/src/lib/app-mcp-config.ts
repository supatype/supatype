import { isMcpTool, type ManifestMcpTool } from "@supatype/shared/mcp-app-tools"
import { isArrayOf, isBoolean, isRecordOf, isShape, isString, nullable, optional } from "./json.js"
import type { Guard } from "./json.js"
import { isMcpModelEntry, type McpModelEntry } from "./app-mcp-model.js"

/**
 * `GET/PATCH /admin/v1/config/mcp`: the narrow-only runtime switch for the app MCP.
 *
 * The schema declares what a model exposes; this only takes things away. A model or operation the
 * schema does not declare is never offered, and the server refuses one that is sent.
 */

/** `"all"` for a model (or `"*"`) switched off whole, else the operations dropped. */
export type DisabledValue = "all" | string[]

/** `{ "<model>": ["delete"] }`, `{ "<model>": "all" }` or `{ "*": "all" }`. */
export type DisabledOperations = Record<string, DisabledValue>

/** The key that stands for every model. */
export const EVERY_MODEL = "*"

export interface McpModelDeclaration {
  model: string
  operations: string[]
}

export interface McpConfig {
  enabled: boolean
  models: McpModelEntry[]
  /** Custom tools; absent from a server that predates them. */
  tools?: ManifestMcpTool[]
  disabled_operations: DisabledOperations
  consent_url: string | null
}

const isAll: Guard<"all"> = (value): value is "all" => value === "all"
const isDisabledValue: Guard<DisabledValue> = (value): value is DisabledValue =>
  isAll(value) || isArrayOf(isString)(value)

const isDisabledOperations: Guard<DisabledOperations> = isRecordOf(isDisabledValue)

export const isMcpConfig: Guard<McpConfig> = isShape({
  enabled: isBoolean,
  models: isArrayOf(isMcpModelEntry),
  tools: optional(isArrayOf(isMcpTool)),
  disabled_operations: isDisabledOperations,
  consent_url: nullable(isString),
})

/** True when `op` of `model` is switched off, by itself, by its model or by the whole app. */
export function isOperationOff(disabled: DisabledOperations, model: string, op: string): boolean {
  if (disabled[EVERY_MODEL] === "all") return true
  const own = disabled[model]
  return own === "all" || (own?.includes(op) ?? false)
}

/** True when every operation `declaration` holds is off. */
export function isModelOff(disabled: DisabledOperations, declaration: McpModelDeclaration): boolean {
  return declaration.operations.every((op) => isOperationOff(disabled, declaration.model, op))
}

/** True when the custom tool `name` is switched off by its own entry or by the whole app. */
export function isToolOff(disabled: DisabledOperations, name: string): boolean {
  return disabled[EVERY_MODEL] === "all" || disabled[name] === "all"
}

export function isEverythingOff(disabled: DisabledOperations): boolean {
  return disabled[EVERY_MODEL] === "all"
}

/** `disabled` without `key`. */
function without(disabled: DisabledOperations, key: string): DisabledOperations {
  return Object.fromEntries(Object.entries(disabled).filter(([name]) => name !== key))
}

/** Everything off, or, turned back on, nothing off: the server holds one value for the lot. */
export function withEverythingOff(off: boolean): DisabledOperations {
  return off ? { [EVERY_MODEL]: "all" } : {}
}

/** One model off whole, or its entry dropped. */
export function withModelOff(disabled: DisabledOperations, model: string, off: boolean): DisabledOperations {
  return off ? { ...disabled, [model]: "all" } : without(disabled, model)
}

/** A custom tool off whole, or its entry dropped. */
export function withToolOff(disabled: DisabledOperations, name: string, off: boolean): DisabledOperations {
  return withModelOff(disabled, name, off)
}

/** The operations of `declaration` that are off after one of them, `op`, is set. */
function offAfter(disabled: DisabledOperations, declaration: McpModelDeclaration, op: string, off: boolean): string[] {
  return declaration.operations.filter((candidate) =>
    candidate === op ? off : isOperationOff(disabled, declaration.model, candidate),
  )
}

/** One operation off or on, the model's other operations as they were. An empty list drops the entry. */
export function withOperationOff(
  disabled: DisabledOperations,
  declaration: McpModelDeclaration,
  change: { op: string; off: boolean },
): DisabledOperations {
  const list = offAfter(disabled, declaration, change.op, change.off)
  const rest = without(disabled, declaration.model)
  return list.length === 0 ? rest : { ...rest, [declaration.model]: list }
}
