import type { ManifestMcpModel } from "@supatype/shared"
import { isArrayOf, isBoolean, isOneOf, isShape, isString, nullable, optional } from "./json.js"

/**
 * One model of `GET /admin/v1/config/mcp`: the manifest's own entry for it. A key the schema left
 * at its default may be absent, so {@link completeModel} fills those before a tool is derived.
 */
const isField = isShape({
  name: isString,
  type: isString,
  readable: isBoolean,
  writable: isBoolean,
  required: isBoolean,
  enum: nullable(isArrayOf(isString)),
  description: nullable(isString),
})

export const isMcpModelEntry = isShape({
  model: isString,
  schema: optional(isString),
  table: isString,
  description: optional(isString),
  tool_prefix: optional(isString),
  operations: isArrayOf(isOneOf(["read", "create", "update", "delete", "publish"])),
  key: optional(isArrayOf(isString)),
  fields: isArrayOf(isField),
  confirm_delete: optional(isBoolean),
  versions: isBoolean,
})

/** A model entry as the server sends it. */
export type McpModelEntry = typeof isMcpModelEntry extends (value: unknown) => value is infer T ? T : never

/** The entry with every default the server leaves out filled in: the table as tool prefix, delete confirmed. */
export function completeModel(entry: McpModelEntry): ManifestMcpModel {
  return {
    ...entry,
    schema: entry.schema ?? "public",
    description: entry.description ?? "",
    tool_prefix: entry.tool_prefix ?? entry.table,
    key: entry.key ?? ["id"],
    confirm_delete: entry.confirm_delete ?? true,
  }
}
