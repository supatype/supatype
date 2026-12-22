import { isArrayOf, isBoolean, isJsonObject, isOneOf, isRecordOf, isShape, isString, isUnknown, type Guard } from "@supatype/shared"
import type { TopicEventTypeAst, TopicFieldAst } from "./schema-ast-v2.js"
import { topicTableName } from "./topic-extractor.js"

/** What the generated `SupatypeTopics` entry needs of a declared topic. */
interface DeclaredTopic {
  name: string
  event: TopicFieldAst[]
  groups: Record<string, unknown>
}

const SCALAR_KINDS = ["string", "number", "boolean", "uuid", "timestamp"] as const

/** The TypeScript a scalar event field has: a UUID and a Timestamp travel as text. */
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

function isEventType(value: unknown): value is TopicEventTypeAst {
  if (!isJsonObject(value)) return false
  if (isScalarKind(value["kind"])) return true
  if (isLiteralsType(value)) return true
  if (value["kind"] === "array") return isEventType(value["items"])
  return value["kind"] === "object" && isArrayOf(isEventField)(value["fields"])
}

function isEventField(value: unknown): value is TopicFieldAst {
  return isShape({ name: isString, optional: isBoolean, type: isUnknown })(value) && isEventType(value.type)
}

const isDeclaredTopic: Guard<DeclaredTopic> = (value): value is DeclaredTopic =>
  isShape({ name: isString, event: isArrayOf(isEventField), groups: isRecordOf(isUnknown) })(value)

/** The key `client.topics` is read by: `order-events` and `order_events` both become `orderEvents`. */
function topicKey(name: string): string {
  return topicTableName(name).replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

function fieldKey(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name)
}

function eventTsType(type: TopicEventTypeAst): string {
  switch (type.kind) {
    case "literals":
      return type.values.map((v) => JSON.stringify(v)).join(" | ")
    case "array": {
      const item = eventTsType(type.items)
      return type.items.kind === "literals" && type.items.values.length > 1 ? `(${item})[]` : `${item}[]`
    }
    case "object":
      return fieldsTsType(type.fields)
    default:
      return SCALAR_TS[type.kind]
  }
}

function fieldsTsType(fields: readonly TopicFieldAst[]): string {
  if (fields.length === 0) return "{}"
  const members = fields.map((f) => `${fieldKey(f.name)}${f.optional ? "?" : ""}: ${eventTsType(f.type)}`)
  return `{ ${members.join("; ")} }`
}

function groupsTsType(groups: Record<string, unknown>): string {
  const names = Object.keys(groups)
  return names.length === 0 ? "never" : names.map((g) => JSON.stringify(g)).join(" | ")
}

function topicEntry(topic: DeclaredTopic): string[] {
  return [
    `    ${topicKey(topic.name)}: {`,
    `      name: ${JSON.stringify(topicTableName(topic.name))}`,
    `      event: ${fieldsTsType(topic.event)}`,
    `      groups: ${groupsTsType(topic.groups)}`,
    "    }",
  ]
}

/**
 * The `SupatypeTopics` entries, one per declared topic and keyed by its camelCase name, which is
 * what types `client.topics.<name>`: its `publish` event and its consumer groups. Nothing is emitted
 * when the schema declares no topic, which leaves `client.topics` taking any name with `unknown` events.
 */
export function topicLines(ast: unknown): string[] {
  const declared = isJsonObject(ast) && Array.isArray(ast["topics"]) ? ast["topics"] : []
  const topics = declared.filter(isDeclaredTopic)
  if (topics.length === 0) return []
  return ["  interface SupatypeTopics {", ...topics.flatMap(topicEntry), "  }"]
}
