/**
 * `Topic<>` declarations, read from a schema file into the `TopicAst` the schema engine reads.
 *
 * Declared the way `Channel<>` is: an exported type alias the checker never evaluates, read here
 * from its syntax. The engine validates a topic again, since a name, a literal and a rule all become
 * SQL there, but a mistake is refused here first, naming the declaration the author wrote.
 *
 * Rules are the model rule language cut down to what a topic can mean (decision D8): `Public`,
 * `Private`, `LoggedIn`, `Role` and `Any`, `All`, `Not` over those. A topic has no row, so a
 * row-bound rule has nothing to bind to, and the check runs inside a `SECURITY DEFINER` function
 * where a row subquery would skip row security.
 */
import ts from "typescript"
import type {
  ExtractedTopicAst,
  TopicDurabilityKind,
  TopicEventTypeAst,
  TopicFieldAst,
} from "./schema-ast-v2.js"

type RuleJson = Record<string, unknown>

/** Reads one access rule's type node. `type-extractor.ts` supplies its own `parseAccessRule`. */
export type TopicRuleParser = (node: ts.TypeNode) => RuleJson

const OPERATIONS = ["publish", "subscribe"] as const
type Operation = (typeof OPERATIONS)[number]
const isOperation = (name: string): name is Operation => OPERATIONS.some((op) => op === name)

const DURABILITIES: readonly TopicDurabilityKind[] = ["relaxed", "durable", "replicated"]
const TOPIC_NAME = /^[a-z][a-z0-9_-]*$/
const MIN_BANDS = 1
const MAX_BANDS = 1024

/** What a topic rule may be, by the `type` the rule parser gives it. Everything else is row-bound or channel-only. */
const TOPIC_RULE_TYPES = new Set(["public", "private", "authenticated", "role", "any", "all", "not"])

const SUPPORTED_TYPES = "string, number, boolean, UUID, Timestamp, string literal unions, nested objects and arrays of these"

/** A topic's table name: the declared name in snake case. */
export function topicTableName(name: string): string {
  return name.replace(/-/g, "_")
}

// ─── Event ───────────────────────────────────────────────────────────────────

interface EventScope {
  topic: string
  aliases: ReadonlyMap<string, ts.TypeNode>
  sourceFile: ts.SourceFile
}

function propertyName(name: ts.PropertyName, sourceFile: ts.SourceFile): string {
  return ts.isStringLiteral(name) ? name.text : name.getText(sourceFile)
}

function refuseType(scope: EventScope, path: string, node: ts.TypeNode): never {
  throw new Error(
    `Topic "${scope.topic}": the event field "${path}" has the type \`${node.getText(scope.sourceFile)}\`, ` +
      `which a topic event cannot hold. Slice 1 takes ${SUPPORTED_TYPES}.`,
  )
}

function literalValues(scope: EventScope, path: string, node: ts.UnionTypeNode): string[] {
  return node.types.map((member) => {
    if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) return member.literal.text
    return refuseType(scope, path, node)
  })
}

function scalarOfReference(node: ts.TypeReferenceNode): TopicEventTypeAst | undefined {
  if (!ts.isIdentifier(node.typeName)) return undefined
  if (node.typeName.text === "UUID") return { kind: "uuid" }
  if (node.typeName.text === "Timestamp") return { kind: "timestamp" }
  return undefined
}

function arrayItem(node: ts.TypeNode): ts.TypeNode | undefined {
  if (ts.isArrayTypeNode(node)) return node.elementType
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Array") {
    return node.typeArguments?.[0]
  }
  return undefined
}

/** One event type, refusing anything outside the slice 1 set. `path` names the field for errors. */
function readEventType(scope: EventScope, path: string, node: ts.TypeNode): TopicEventTypeAst {
  if (ts.isParenthesizedTypeNode(node)) return readEventType(scope, path, node.type)
  if (node.kind === ts.SyntaxKind.StringKeyword) return { kind: "string" }
  if (node.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" }
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "boolean" }
  if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return { kind: "literals", values: [node.literal.text] }
  if (ts.isUnionTypeNode(node)) return { kind: "literals", values: literalValues(scope, path, node) }
  if (ts.isTypeLiteralNode(node)) return { kind: "object", fields: readFields(scope, node, path) }
  const item = arrayItem(node)
  if (item !== undefined) return { kind: "array", items: readEventType(scope, `${path}[]`, item) }
  if (ts.isTypeReferenceNode(node)) {
    const scalar = scalarOfReference(node)
    if (scalar !== undefined) return scalar
    const alias = ts.isIdentifier(node.typeName) ? scope.aliases.get(node.typeName.text) : undefined
    if (alias !== undefined) return readEventType(scope, path, alias)
  }
  return refuseType(scope, path, node)
}

function readFields(scope: EventScope, literal: ts.TypeLiteralNode, parent: string): TopicFieldAst[] {
  const fields: TopicFieldAst[] = []
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) {
      throw new Error(`Topic "${scope.topic}": the event has a member that is not a plain \`name: type\` field.`)
    }
    const name = propertyName(member.name, scope.sourceFile)
    const path = parent === "" ? name : `${parent}.${name}`
    fields.push({ name, type: readEventType(scope, path, member.type), optional: member.questionToken !== undefined })
  }
  return fields
}

function readEvent(scope: EventScope, node: ts.TypeNode | undefined): TopicFieldAst[] {
  const resolved = node !== undefined && ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)
    ? scope.aliases.get(node.typeName.text)
    : node
  if (resolved === undefined || !ts.isTypeLiteralNode(resolved)) {
    throw new Error(`Topic "${scope.topic}" needs an event, as in { event: { orderId: UUID; total: number } }.`)
  }
  return readFields(scope, resolved, "")
}

// ─── Options ─────────────────────────────────────────────────────────────────

function memberType(config: ts.TypeLiteralNode, key: string): ts.TypeNode | undefined {
  for (const member of config.members) {
    if (ts.isPropertySignature(member) && ts.isIdentifier(member.name) && member.name.text === key) return member.type
  }
  return undefined
}

function stringLiteral(node: ts.TypeNode | undefined): string | undefined {
  return node !== undefined && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) ? node.literal.text : undefined
}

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

function readBands(topic: string, node: ts.TypeNode | undefined): number | undefined {
  if (node === undefined) return undefined
  const value = ts.isLiteralTypeNode(node) && ts.isNumericLiteral(node.literal) ? Number(node.literal.text) : Number.NaN
  if (!Number.isInteger(value) || value < MIN_BANDS || value > MAX_BANDS) {
    throw new Error(`Topic "${topic}": bands must be a whole number literal from ${MIN_BANDS} to ${MAX_BANDS}.`)
  }
  return value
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

// ─── Rules ───────────────────────────────────────────────────────────────────

function isRule(value: unknown): value is RuleJson {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Refuse any rule outside D8, at any depth, naming where it stands. */
function checkRule(where: string, rule: unknown): void {
  if (!isRule(rule)) return
  const type = typeof rule["type"] === "string" ? rule["type"] : "unknown"
  if (!TOPIC_RULE_TYPES.has(type)) {
    throw new Error(
      `${where} uses a ${type} rule, which needs a row to bind to, and a topic has none. ` +
        "Topic rules are Public, Private, LoggedIn, Role<...> and Any, All and Not over those.",
    )
  }
  const inner = rule["rules"]
  if (Array.isArray(inner)) for (const member of inner) checkRule(where, member)
  checkRule(where, rule["rule"])
}

function readAccess(topic: string, node: ts.TypeNode | undefined, parseRule: TopicRuleParser): ExtractedTopicAst["access"] {
  const access: ExtractedTopicAst["access"] = {}
  if (node === undefined) return access
  if (!ts.isTypeLiteralNode(node)) throw new Error(`Topic "${topic}": access must be an object with publish and subscribe.`)
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) continue
    const operation = ts.isIdentifier(member.name) ? member.name.text : ""
    if (!isOperation(operation)) {
      throw new Error(`Topic "${topic}": access has "${operation}". A topic has two operations: publish or subscribe.`)
    }
    const rule = parseRule(member.type)
    checkRule(`Topic "${topic}": the ${operation} rule`, rule)
    access[operation] = rule
  }
  return access
}

function readGroups(topic: string, node: ts.TypeNode | undefined, sourceFile: ts.SourceFile, parseRule: TopicRuleParser): Record<string, RuleJson> {
  const groups: Record<string, RuleJson> = {}
  if (node === undefined) return groups
  if (!ts.isTypeLiteralNode(node)) throw new Error(`Topic "${topic}": groups must be an object of group name to rule.`)
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) continue
    const group = propertyName(member.name, sourceFile)
    const rule = parseRule(member.type)
    checkRule(`Topic "${topic}": the rule of group "${group}"`, rule)
    groups[group] = rule
  }
  return groups
}

// ─── Declaration ─────────────────────────────────────────────────────────────

function readTopic(
  reference: ts.TypeReferenceNode,
  sourceFile: ts.SourceFile,
  aliases: ReadonlyMap<string, ts.TypeNode>,
  parseRule: TopicRuleParser,
): ExtractedTopicAst {
  const [nameArg, configArg] = reference.typeArguments ?? []
  const name = stringLiteral(nameArg)
  if (name === undefined || !TOPIC_NAME.test(name)) {
    throw new Error(
      'A Topic<> name must be a string literal of lower case letters, digits, - and _ starting with a letter, as in Topic<"order-events", { ... }>.',
    )
  }
  if (configArg === undefined || !ts.isTypeLiteralNode(configArg)) {
    throw new Error(`Topic "${name}": Topic<"${name}", ...> needs a config object with an event, as in { event: { orderId: UUID } }.`)
  }
  const event = readEvent({ topic: name, aliases, sourceFile }, memberType(configArg, "event"))
  const key = readKey(name, memberType(configArg, "key"), event)
  const bands = readBands(name, memberType(configArg, "bands"))
  const retention = readRetention(name, memberType(configArg, "retention"))
  const durability = readDurability(name, memberType(configArg, "durability"))
  return {
    name,
    event,
    ...(key !== undefined && { key }),
    ...(bands !== undefined && { bands }),
    ...(retention !== undefined && { retention }),
    ...(durability !== undefined && { durability }),
    access: readAccess(name, memberType(configArg, "access"), parseRule),
    groups: readGroups(name, memberType(configArg, "groups"), sourceFile, parseRule),
  }
}

/** The type aliases of a file that are plain types, for an event written as `event: OrderEvent`. */
function plainAliases(sourceFile: ts.SourceFile): Map<string, ts.TypeNode> {
  const aliases = new Map<string, ts.TypeNode>()
  for (const stmt of sourceFile.statements) {
    if (ts.isTypeAliasDeclaration(stmt)) aliases.set(stmt.name.text, stmt.type)
  }
  return aliases
}

/** Every `Topic<>` alias in a file, in declaration order. */
export function collectTopics(sourceFile: ts.SourceFile, parseRule: TopicRuleParser): ExtractedTopicAst[] {
  const aliases = plainAliases(sourceFile)
  const found: ExtractedTopicAst[] = []
  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt) || !ts.isTypeReferenceNode(stmt.type)) continue
    if (!ts.isIdentifier(stmt.type.typeName) || stmt.type.typeName.text !== "Topic") continue
    found.push(readTopic(stmt.type, sourceFile, aliases, parseRule))
  }
  return found
}

/** Refuse two topics whose names become one table (`order-events` and `order_events`). */
export function assertTopicsAreDistinct(topics: readonly ExtractedTopicAst[]): void {
  const seen = new Map<string, string>()
  for (const topic of topics) {
    const table = topicTableName(topic.name)
    const earlier = seen.get(table)
    if (earlier !== undefined) {
      throw new Error(
        `Topics "${earlier}" and "${topic.name}" both become the table topics.${table}. Give them different names.`,
      )
    }
    seen.set(table, topic.name)
  }
}
