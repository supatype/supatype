/**
 * `Queue<>` declarations, read from a schema file into the `queues` of the schema AST.
 *
 * Declared the way `Topic<>` is, and its name, message and rules are read as a topic's are
 * (`messaging-declaration.ts`); what is here is what only a queue has. What a declaration leaves out
 * is left out of the AST, for the engine to default.
 */
import ts from "typescript"
import {
  assertNamesAreDistinct,
  collectDeclarations,
  memberType,
  propertyName,
  readAccess,
  readShape,
  readWhole,
  stringLiteral,
  type DeclarationScope,
  type MessagingKind,
  type MessagingRuleParser,
} from "./messaging-declaration.js"
import type { ExtractedQueueAst, QueueHandlerAst } from "./schema-ast-v2.js"

const QUEUE: MessagingKind = {
  label: "Queue",
  noun: "message",
  inDatabase: "the queue queues.",
  declarationExample: 'Queue<"send-welcome", { ... }>',
  configExample: "a message, as in { message: { userId: UUID } }",
  shapeExample: '{ message: { userId: UUID; locale: "en" | "de" } }',
}

const QUEUE_OPTIONS = ["message", "visibility", "attempts", "backoff", "retention", "partitions", "access", "handler"]
const HANDLER_SETTINGS = ["function", "batch", "timeout"]
const MAX_PARTITIONS = 1024
const MAX_BATCH = 100

/** A count and a unit, as the engine reads a topic's retention. */
const DURATION = /^\+?(\d+) +(?:second|minute|hour|day|week)s?$/
const MAX_DURATION_COUNT = 4294967295

/** Refuse a member outside `known`, so a misspelt option is not dropped in silence. */
function assertKnownMembers(scope: DeclarationScope, node: ts.TypeLiteralNode, known: readonly string[], what: string): void {
  for (const member of node.members) {
    const written = member.name === undefined ? "" : propertyName(member.name, scope.sourceFile)
    if (known.includes(written)) continue
    throw new Error(`Queue "${scope.name}": "${written}" is not a ${what} (${known.join(", ")}).`)
  }
}

/** A count and a unit. `min` is 0 for a backoff, where nothing means retry at once. */
function readDuration(queue: string, config: ts.TypeLiteralNode, key: string, min = 1): string | undefined {
  const node = memberType(config, key)
  if (node === undefined) return undefined
  const text = stringLiteral(node)
  const count = Number(DURATION.exec(text?.trim() ?? "")?.[1] ?? Number.NaN)
  if (text === undefined || !(count >= min && count <= MAX_DURATION_COUNT)) {
    throw new Error(
      `Queue "${queue}": ${key} must be a count and a unit, such as "30 seconds" (units: second, minute, hour, day, week).`,
    )
  }
  return text
}

function readHandler(scope: DeclarationScope, config: ts.TypeLiteralNode): QueueHandlerAst | undefined {
  const node = memberType(config, "handler")
  if (node === undefined) return undefined
  const { name } = scope
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(`Queue "${name}": handler must be an object, as in { function: "send-welcome" }.`)
  }
  assertKnownMembers(scope, node, HANDLER_SETTINGS, "handler setting")
  const target = stringLiteral(memberType(node, "function"))
  if (target === undefined || target.trim() === "") {
    throw new Error(`Queue "${name}": handler.function must name an edge function, as in { function: "send-welcome" }.`)
  }
  const batch = readWhole(scope, memberType(node, "batch"), "handler.batch", MAX_BATCH)
  const timeout = readWhole(scope, memberType(node, "timeout"), "handler.timeout")
  return { function: target, ...(batch !== undefined && { batch }), ...(timeout !== undefined && { timeout }) }
}

function readQueue(scope: DeclarationScope, config: ts.TypeLiteralNode, parseRule: MessagingRuleParser): ExtractedQueueAst {
  const { name } = scope
  assertKnownMembers(scope, config, QUEUE_OPTIONS, "queue option")
  const message = readShape(scope, config)
  const visibility = readDuration(name, config, "visibility")
  const attempts = readWhole(scope, memberType(config, "attempts"), "attempts")
  const backoff = readDuration(name, config, "backoff", 0)
  const retention = readDuration(name, config, "retention")
  const partitions = readWhole(scope, memberType(config, "partitions"), "partitions", MAX_PARTITIONS)
  const access = readAccess(scope, config, ["send", "receive"], parseRule)
  const handler = readHandler(scope, config)
  return {
    name,
    message,
    ...(visibility !== undefined && { visibility }),
    ...(attempts !== undefined && { attempts }),
    ...(backoff !== undefined && { backoff }),
    ...(retention !== undefined && { retention }),
    ...(partitions !== undefined && { partitions }),
    access,
    ...(handler !== undefined && { handler }),
  }
}

/** Every `Queue<>` alias in a file, in declaration order. */
export function collectQueues(sourceFile: ts.SourceFile, parseRule: MessagingRuleParser): ExtractedQueueAst[] {
  return collectDeclarations(QUEUE, sourceFile, (scope, config) => readQueue(scope, config, parseRule))
}

/** Refuse two queues whose names become one queue in the database. */
export function assertQueuesAreDistinct(queues: readonly ExtractedQueueAst[]): void {
  assertNamesAreDistinct(QUEUE, queues)
}
