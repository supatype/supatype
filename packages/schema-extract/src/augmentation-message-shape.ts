/**
 * The TypeScript a topic's event and a queue's message have in the client augmentation, and the
 * guards that read their fields back from an AST.
 */
import { isArrayOf, isBoolean, isJsonObject, isOneOf, isShape, isString, isUnknown, type Guard } from "@supatype/shared"
import { snakeName } from "./messaging-declaration.js"
import type { MessageFieldAst, MessageTypeAst } from "./schema-ast-v2.js"

const SCALAR_KINDS = ["string", "number", "boolean", "uuid", "timestamp"] as const

/** The TypeScript a scalar field has: a UUID and a Timestamp travel as text. */
const SCALAR_TS: Readonly<Record<(typeof SCALAR_KINDS)[number], string>> = {
  string: "string",
  number: "number",
  boolean: "boolean",
  uuid: "string",
  timestamp: "string",
}

const isScalarKind = isOneOf(SCALAR_KINDS)

const isLiteralsType: Guard<{ kind: "literals"; values: string[] }> = isShape({
  kind: isOneOf(["literals"] as const),
  values: isArrayOf(isString),
})

function isMessageType(value: unknown): value is MessageTypeAst {
  if (!isJsonObject(value)) return false
  if (isScalarKind(value["kind"])) return true
  if (isLiteralsType(value)) return true
  if (value["kind"] === "array") return isMessageType(value["items"])
  return value["kind"] === "object" && isArrayOf(isMessageField)(value["fields"])
}

export function isMessageField(value: unknown): value is MessageFieldAst {
  return isShape({ name: isString, optional: isBoolean, type: isUnknown })(value) && isMessageType(value.type)
}

/** The key `client.topics` and `client.queues` are read by: `order-events` is `orderEvents`. */
export function clientKey(name: string): string {
  return snakeName(name).replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

function fieldKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name)
}

function messageTsType(type: MessageTypeAst): string {
  switch (type.kind) {
    case "literals":
      return type.values.map((v) => JSON.stringify(v)).join(" | ")
    case "array": {
      const item = messageTsType(type.items)
      return type.items.kind === "literals" && type.items.values.length > 1 ? `(${item})[]` : `${item}[]`
    }
    case "object":
      return fieldsTsType(type.fields)
    default:
      return SCALAR_TS[type.kind]
  }
}

export function fieldsTsType(fields: readonly MessageFieldAst[]): string {
  if (fields.length === 0) return "{}"
  const members = fields.map((f) => `${fieldKey(f.name)}${f.optional ? "?" : ""}: ${messageTsType(f.type)}`)
  return `{ ${members.join("; ")} }`
}
