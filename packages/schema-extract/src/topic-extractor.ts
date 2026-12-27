/**
 * `Topic<>` declarations, read from a schema file into the `TopicAst` the schema engine reads.
 *
 * Declared the way `Channel<>` is: an exported type alias the checker never evaluates, read here
 * from its syntax. The name, the event and the rules are read as a queue's are
 * (`messaging-declaration.ts`); what is here is what only a topic has.
 */
import ts from "typescript"
import {
  assertNamesAreDistinct,
  collectDeclarations,
  memberType,
  propertyName,
  readAccess,
  readRule,
  readShape,
  readWhole,
  stringLiteral,
  type DeclarationScope,
  type MessagingKind,
  type MessagingRuleParser,
  type RuleJson,
} from "./messaging-declaration.js"
import type { ExtractedTopicAst, TopicDurabilityKind, TopicFieldAst } from "./schema-ast-v2.js"

const TOPIC: MessagingKind = {
  label: "Topic",
  noun: "event",
  inDatabase: "the table topics.",
  declarationExample: 'Topic<"order-events", { ... }>',
  configExample: "an event, as in { event: { orderId: UUID } }",
  shapeExample: "{ event: { orderId: UUID; total: number } }",
}

const DURABILITIES: readonly TopicDurabilityKind[] = ["relaxed", "durable", "replicated"]
const MAX_BANDS = 1024

// ─── Options ─────────────────────────────────────────────────────────────────

function readKey(topic: string, node: ts.TypeNode | undefined, event: readonly TopicFieldAst[]): string | undefined {
  if (node === undefined) return undefined
  const key = stringLiteral(node)
  const field = event.find((f) => f.name === key)
  if (key === undefined || field === undefined) {
    throw new Error(`Topic "${topic}": key must name a top-level field of the event, as in key: "orderId".`)
  }
  if (field.type.kind !== "string" && field.type.kind !== "uuid") {
    throw new Error(`Topic "${topic}": key "${key}" must be a string or UUID field, since its value picks the band.`)
  }
  return key
}

function readRetention(topic: string, node: ts.TypeNode | undefined): string | undefined {
  if (node === undefined) return undefined
  const text = stringLiteral(node)
  if (text === undefined || text.trim() === "") {
    throw new Error(`Topic "${topic}": retention must be a string literal such as "30 days".`)
  }
  return text
}

function readDurability(topic: string, node: ts.TypeNode | undefined): TopicDurabilityKind | undefined {
  if (node === undefined) return undefined
  const text = stringLiteral(node)
  const found = DURABILITIES.find((d) => d === text)
  if (found === undefined) {
    throw new Error(`Topic "${topic}": durability must be one of ${DURABILITIES.map((d) => `"${d}"`).join(", ")}.`)
  }
  return found
}

function readGroups(
  scope: DeclarationScope,
  node: ts.TypeNode | undefined,
  parseRule: MessagingRuleParser,
): Record<string, RuleJson> {
  const groups: Record<string, RuleJson> = {}
  if (node === undefined) return groups
  if (!ts.isTypeLiteralNode(node)) throw new Error(`Topic "${scope.name}": groups must be an object of group name to rule.`)
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) continue
    const group = propertyName(member.name, scope.sourceFile)
    groups[group] = readRule(scope, `the rule of group "${group}"`, member.type, parseRule)
  }
  return groups
}

// ─── Declaration ─────────────────────────────────────────────────────────────

function readTopic(scope: DeclarationScope, config: ts.TypeLiteralNode, parseRule: MessagingRuleParser): ExtractedTopicAst {
  const { name } = scope
  const event = readShape(scope, config)
  const key = readKey(name, memberType(config, "key"), event)
  const bands = readWhole(scope, memberType(config, "bands"), "bands", MAX_BANDS)
  const retention = readRetention(name, memberType(config, "retention"))
  const durability = readDurability(name, memberType(config, "durability"))
  return {
    name,
    event,
    ...(key !== undefined && { key }),
    ...(bands !== undefined && { bands }),
    ...(retention !== undefined && { retention }),
    ...(durability !== undefined && { durability }),
    access: readAccess(scope, config, ["publish", "subscribe"], parseRule),
    groups: readGroups(scope, memberType(config, "groups"), parseRule),
  }
}

/** Every `Topic<>` alias in a file, in declaration order. */
export function collectTopics(sourceFile: ts.SourceFile, parseRule: MessagingRuleParser): ExtractedTopicAst[] {
  return collectDeclarations(TOPIC, sourceFile, (scope, config) => readTopic(scope, config, parseRule))
}

/** Refuse two topics whose names become one table (`order-events` and `order_events`) or one client property. */
export function assertTopicsAreDistinct(topics: readonly ExtractedTopicAst[]): void {
  assertNamesAreDistinct(TOPIC, topics)
}
