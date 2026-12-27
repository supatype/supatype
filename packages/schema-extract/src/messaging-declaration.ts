/**
 * What `Topic<>` and `Queue<>` share when they are read from a schema file: the declaration's name,
 * the shape of what travels (a topic's event, a queue's message) and the access rules.
 *
 * Both are exported type aliases the checker never evaluates, read here from their syntax. The
 * engine validates them again, since a name, a literal and a rule all become SQL there, but a
 * mistake is refused here first, naming the declaration the author wrote.
 *
 * Rules are the model rule language cut down to what a topic or a queue can mean: `Public`,
 * `Private`, `LoggedIn`, `Role` and `Any`, `All`, `Not` over those. Neither has a row, so a
 * row-bound rule has nothing to bind to, and the check runs inside a `SECURITY DEFINER` function
 * where a row subquery would skip row security.
 */
import ts from "typescript"
import { isJsonObject } from "@supatype/shared"
import type { MessageFieldAst, MessageTypeAst } from "./schema-ast-v2.js"

export type RuleJson = Record<string, unknown>

/** Reads one access rule's type node. `type-extractor.ts` supplies its own `parseAccessRule`. */
export type MessagingRuleParser = (node: ts.TypeNode) => RuleJson

/** The words one kind of declaration is refused in. */
export interface MessagingKind {
  label: "Topic" | "Queue"
  noun: "event" | "message"
  /** What a declaration's snake case name becomes, as in `the table topics.`. */
  inDatabase: string
  /** A declaration and a config, as an author would write them. */
  declarationExample: string
  configExample: string
  shapeExample: string
}

/** One declaration being read: its kind, its name and the file it stands in. */
export interface DeclarationScope {
  kind: MessagingKind
  name: string
  aliases: ReadonlyMap<string, ts.TypeNode>
  sourceFile: ts.SourceFile
}

/** One `-` or `_` between parts, none doubled or trailing, which the client could not turn back. */
const DECLARED_NAME = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/

const SUPPORTED_TYPES = "string, number, boolean, UUID, Timestamp, string literal unions, nested objects and arrays of these"

/** What a topic or queue rule may be, by the `type` the rule parser gives it. */
const MESSAGING_RULE_TYPES = new Set(["public", "private", "authenticated", "role", "any", "all", "not"])

// ─── Names ───────────────────────────────────────────────────────────────────

/** The name in SQL: the declared name in snake case. */
export function snakeName(name: string): string {
  return name.replace(/-/g, "_")
}

export function isDeclaredName(name: string): boolean {
  return DECLARED_NAME.test(name)
}

/**
 * The property a declared name has on the client, as the engine derives it: `order-events` is
 * `orderEvents`. A part that starts with a digit has no capital to mark it, so it keeps its
 * underscore (`batch-2` is `batch_2`), and the client turns every property back into the name in SQL.
 */
export function camelName(name: string): string {
  const [first = "", ...rest] = name.split(/[-_]/)
  const parts = rest.map((part) => (/^[0-9]/.test(part) ? `_${part}` : part.charAt(0).toUpperCase() + part.slice(1)))
  return first + parts.join("")
}

/**
 * Refuse two declarations of one kind whose names are one in the database. Accepted names that
 * differ there differ on the client too.
 */
export function assertNamesAreDistinct(kind: MessagingKind, declared: readonly { name: string }[]): void {
  const seen = new Map<string, string>()
  for (const { name } of declared) {
    const earlier = seen.get(snakeName(name))
    if (earlier !== undefined) {
      throw new Error(
        `${kind.label}s "${earlier}" and "${name}" both become ${kind.inDatabase}${snakeName(name)}. Give them different names.`,
      )
    }
    seen.set(snakeName(name), name)
  }
}

// ─── Syntax ──────────────────────────────────────────────────────────────────

export function propertyName(name: ts.PropertyName, sourceFile: ts.SourceFile): string {
  return ts.isStringLiteral(name) ? name.text : name.getText(sourceFile)
}

export function memberType(config: ts.TypeLiteralNode, key: string): ts.TypeNode | undefined {
  for (const member of config.members) {
    if (ts.isPropertySignature(member) && ts.isIdentifier(member.name) && member.name.text === key) return member.type
  }
  return undefined
}

export function stringLiteral(node: ts.TypeNode | undefined): string | undefined {
  return node !== undefined && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal) ? node.literal.text : undefined
}

/** The type aliases of a file that are plain types, for a shape written as `event: OrderEvent`. */
function plainAliases(sourceFile: ts.SourceFile): Map<string, ts.TypeNode> {
  const aliases = new Map<string, ts.TypeNode>()
  for (const stmt of sourceFile.statements) {
    if (ts.isTypeAliasDeclaration(stmt)) aliases.set(stmt.name.text, stmt.type)
  }
  return aliases
}

// ─── Shape ───────────────────────────────────────────────────────────────────

function refuseType(scope: DeclarationScope, path: string, node: ts.TypeNode): never {
  const { label, noun } = scope.kind
  throw new Error(
    `${label} "${scope.name}": the ${noun} field "${path}" has the type \`${node.getText(scope.sourceFile)}\`, ` +
      `which a ${label.toLowerCase()} ${noun} cannot hold. It takes ${SUPPORTED_TYPES}.`,
  )
}

function literalValues(scope: DeclarationScope, path: string, node: ts.UnionTypeNode): string[] {
  return node.types.map((member) => {
    if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) return member.literal.text
    return refuseType(scope, path, node)
  })
}

function scalarOfReference(node: ts.TypeReferenceNode): MessageTypeAst | undefined {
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

function keywordType(node: ts.TypeNode): MessageTypeAst | undefined {
  if (node.kind === ts.SyntaxKind.StringKeyword) return { kind: "string" }
  if (node.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" }
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "boolean" }
  return undefined
}

/** One field type, refusing anything outside the supported set. `path` names the field for errors. */
function readFieldType(scope: DeclarationScope, path: string, node: ts.TypeNode): MessageTypeAst {
  if (ts.isParenthesizedTypeNode(node)) return readFieldType(scope, path, node.type)
  const keyword = keywordType(node)
  if (keyword !== undefined) return keyword
  const literal = stringLiteral(node)
  if (literal !== undefined) return { kind: "literals", values: [literal] }
  if (ts.isUnionTypeNode(node)) return { kind: "literals", values: literalValues(scope, path, node) }
  if (ts.isTypeLiteralNode(node)) return { kind: "object", fields: readFields(scope, node, path) }
  const item = arrayItem(node)
  if (item !== undefined) return { kind: "array", items: readFieldType(scope, `${path}[]`, item) }
  if (ts.isTypeReferenceNode(node)) {
    const scalar = scalarOfReference(node)
    if (scalar !== undefined) return scalar
    const alias = ts.isIdentifier(node.typeName) ? scope.aliases.get(node.typeName.text) : undefined
    if (alias !== undefined) return readFieldType(scope, path, alias)
  }
  return refuseType(scope, path, node)
}

function readFields(scope: DeclarationScope, literal: ts.TypeLiteralNode, parent: string): MessageFieldAst[] {
  const fields: MessageFieldAst[] = []
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) {
      throw new Error(
        `${scope.kind.label} "${scope.name}": the ${scope.kind.noun} has a member that is not a plain \`name: type\` field.`,
      )
    }
    const name = propertyName(member.name, scope.sourceFile)
    const path = parent === "" ? name : `${parent}.${name}`
    fields.push({ name, type: readFieldType(scope, path, member.type), optional: member.questionToken !== undefined })
  }
  return fields
}

/** A topic's `event` or a queue's `message`: an object type, written inline or as an alias. */
export function readShape(scope: DeclarationScope, config: ts.TypeLiteralNode): MessageFieldAst[] {
  const node = memberType(config, scope.kind.noun)
  const resolved = node !== undefined && ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)
    ? scope.aliases.get(node.typeName.text)
    : node
  if (resolved === undefined || !ts.isTypeLiteralNode(resolved)) {
    const article = scope.kind.noun === "event" ? "an" : "a"
    throw new Error(`${scope.kind.label} "${scope.name}" needs ${article} ${scope.kind.noun}, as in ${scope.kind.shapeExample}.`)
  }
  return readFields(scope, resolved, "")
}

// ─── Numbers ─────────────────────────────────────────────────────────────────

/** A whole number literal from 1, up to `max` when there is one. `option` is what the refusal calls it. */
export function readWhole(scope: DeclarationScope, node: ts.TypeNode | undefined, option: string, max?: number): number | undefined {
  if (node === undefined) return undefined
  const value = ts.isLiteralTypeNode(node) && ts.isNumericLiteral(node.literal) ? Number(node.literal.text) : Number.NaN
  if (!Number.isInteger(value) || value < 1 || (max !== undefined && value > max)) {
    const range = max === undefined ? "of 1 or more" : `from 1 to ${max}`
    throw new Error(`${scope.kind.label} "${scope.name}": ${option} must be a whole number literal ${range}.`)
  }
  return value
}

// ─── Rules ───────────────────────────────────────────────────────────────────

/** Refuse any rule outside the messaging set, at any depth, naming where it stands. */
function checkRule(kind: MessagingKind, where: string, rule: unknown): void {
  if (!isJsonObject(rule)) return
  const type = typeof rule["type"] === "string" ? rule["type"] : "unknown"
  if (!MESSAGING_RULE_TYPES.has(type)) {
    throw new Error(
      `${where} uses a ${type} rule, which needs a row to bind to, and a ${kind.label.toLowerCase()} has none. ` +
        `${kind.label} rules are Public, Private, LoggedIn, Role<...> and Any, All and Not over those.`,
    )
  }
  const inner = rule["rules"]
  if (Array.isArray(inner)) for (const member of inner) checkRule(kind, where, member)
  checkRule(kind, where, rule["rule"])
}

/** One rule, checked. `where` names it after the declaration, as in `the send rule`. */
export function readRule(scope: DeclarationScope, where: string, node: ts.TypeNode, parseRule: MessagingRuleParser): RuleJson {
  const rule = parseRule(node)
  checkRule(scope.kind, `${scope.kind.label} "${scope.name}": ${where}`, rule)
  return rule
}

/** The `access` of a declaration: a rule for each of its two operations that names one. */
export function readAccess<Operation extends string>(
  scope: DeclarationScope,
  config: ts.TypeLiteralNode,
  operations: readonly [Operation, Operation],
  parseRule: MessagingRuleParser,
): Partial<Record<Operation, RuleJson>> {
  const access: Partial<Record<Operation, RuleJson>> = {}
  const node = memberType(config, "access")
  if (node === undefined) return access
  const { label } = scope.kind
  const [first, second] = operations
  if (!ts.isTypeLiteralNode(node)) throw new Error(`${label} "${scope.name}": access must be an object with ${first} and ${second}.`)
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || member.type === undefined) continue
    const written = ts.isIdentifier(member.name) ? member.name.text : ""
    const operation = operations.find((op) => op === written)
    if (operation === undefined) {
      throw new Error(
        `${label} "${scope.name}": access has "${written}". A ${label.toLowerCase()} has two operations: ${first} or ${second}.`,
      )
    }
    access[operation] = readRule(scope, `the ${operation} rule`, member.type, parseRule)
  }
  return access
}

// ─── Declarations ────────────────────────────────────────────────────────────

function readHeader(
  kind: MessagingKind,
  reference: ts.TypeReferenceNode,
): { name: string; config: ts.TypeLiteralNode } {
  const [nameArg, configArg] = reference.typeArguments ?? []
  const name = stringLiteral(nameArg)
  if (name === undefined || !isDeclaredName(name)) {
    throw new Error(
      `A ${kind.label}<> name must be a string literal of lower case letters, digits, - and _ starting with a letter, with no doubled or trailing - or _, as in ${kind.declarationExample}.`,
    )
  }
  if (configArg === undefined || !ts.isTypeLiteralNode(configArg)) {
    throw new Error(`${kind.label} "${name}": ${kind.label}<"${name}", ...> needs a config object with ${kind.configExample}.`)
  }
  return { name, config: configArg }
}

/** Every alias of the kind in a file (`Topic<>` or `Queue<>`), read in declaration order. */
export function collectDeclarations<T>(
  kind: MessagingKind,
  sourceFile: ts.SourceFile,
  read: (scope: DeclarationScope, config: ts.TypeLiteralNode) => T,
): T[] {
  const aliases = plainAliases(sourceFile)
  const found: T[] = []
  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt) || !ts.isTypeReferenceNode(stmt.type)) continue
    if (!ts.isIdentifier(stmt.type.typeName) || stmt.type.typeName.text !== kind.label) continue
    const { name, config } = readHeader(kind, stmt.type)
    found.push(read({ kind, name, aliases, sourceFile }, config))
  }
  return found
}
