import { isArrayOf, isJsonObject, isRecordOf, isShape, isString, isUnknown, type Guard } from "@supatype/shared"
import { clientKey, fieldsTsType, isMessageField } from "./augmentation-message-shape.js"
import { snakeName } from "./messaging-declaration.js"
import type { MessageFieldAst } from "./schema-ast-v2.js"

/** What the generated `SupatypeTopics` entry needs of a declared topic. */
interface DeclaredTopic {
  name: string
  event: MessageFieldAst[]
  groups: Record<string, unknown>
}

const isDeclaredTopic: Guard<DeclaredTopic> = (value): value is DeclaredTopic =>
  isShape({ name: isString, event: isArrayOf(isMessageField), groups: isRecordOf(isUnknown) })(value)

function groupsTsType(groups: Record<string, unknown>): string {
  const names = Object.keys(groups)
  return names.length === 0 ? "never" : names.map((g) => JSON.stringify(g)).join(" | ")
}

function topicEntry(topic: DeclaredTopic): string[] {
  return [
    `    ${clientKey(topic.name)}: {`,
    `      name: ${JSON.stringify(snakeName(topic.name))}`,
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
