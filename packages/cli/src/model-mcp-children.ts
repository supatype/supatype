/**
 * The checks on a model's `mcp.children`: the relations an agent can write through the parent's
 * tools (app MCP phase 4, spec 3.1).
 *
 * Two passes, because some refusals need only the parent's own declaration and the rest need the
 * child model beside it. Every message names the parent, the relation and the fix.
 */
import { astModels, objectAt, primaryKeyColumn } from "./ast-read.js"
import { columnNameOf } from "./augmentation-generator.js"
import { operationsOf } from "./mcp-app-manifest.js"
import { keepsDrafts } from "./model-versioning.js"
import { CHILD_OPERATIONS, MAX_CHILDREN, type ChildOperation } from "@supatype/shared"
import type { McpOperationName, ParsedMcpChild } from "./model-mcp.js"
import type { ModelMcpChildAst } from "./schema-ast-v2.js"

type Meta = Record<string, unknown>

function isChildOperation(name: string): name is ChildOperation {
  return (CHILD_OPERATIONS as readonly string[]).includes(name)
}

/**
 * The names a setting lists, every one of them in `allowed`. Refuses an empty list and the first name
 * that is not allowed. `where` opens the message, `kind` names what the entries are, and `consequence`
 * says what an empty list would mean.
 */
export function assertNamesFrom<T extends string>(
  where: string,
  listed: readonly string[],
  allowed: readonly T[],
  wording: { kind: string; consequence?: string },
): T[] {
  const isAllowed = (name: string): name is T => (allowed as readonly string[]).includes(name)
  if (listed.length === 0) {
    throw new Error(`${where} lists no operation${wording.consequence ?? ""}. List at least one of ${allowed.join(", ")}.`)
  }
  const unknown = listed.find((name) => !isAllowed(name))
  if (unknown !== undefined) {
    const article = /^[aeiou]/.test(wording.kind) ? "an" : "a"
    throw new Error(`${where} names "${unknown}", which is not ${article} ${wording.kind} (${allowed.join(", ")}).`)
  }
  return listed.filter(isAllowed)
}

/**
 * One `mcp.children` entry as declared, read from a raw AST object or a parsed one: the ops it names
 * that are child operations, and `max` and `via` only when written. The one place these are read.
 */
export function readChild(declared: unknown): ModelMcpChildAst {
  const entry = objectAt(declared) ?? {}
  const ops = entry["ops"]
  const max = entry["max"]
  const via = entry["via"]
  return {
    ops: Array.isArray(ops) ? ops.filter((op): op is ChildOperation => typeof op === "string" && isChildOperation(op)) : [],
    ...(typeof max === "number" && { max }),
    ...(typeof via === "string" && { via }),
  }
}

function assertOpsAreReadable(model: string, relation: string, ops: readonly string[] | undefined): ChildOperation[] {
  const setting = `\`mcp.children.${relation}`
  if (ops === undefined) {
    throw new Error(`Model "${model}": ${setting}\` needs \`ops\`, a tuple of what the parent's tools may do to these children, such as ["create", "update"].`)
  }
  return assertNamesFrom(`Model "${model}": ${setting}.ops\``, ops, CHILD_OPERATIONS, { kind: "child operation" })
}

function assertMaxIsInRange(model: string, relation: string, max: number | undefined): void {
  if (max === undefined || (Number.isInteger(max) && max >= 1 && max <= MAX_CHILDREN)) return
  throw new Error(`Model "${model}": \`mcp.children.${relation}.max\` must be a whole number from 1 to ${MAX_CHILDREN}.`)
}

/** The parent-side checks: ops and max read cleanly, and the parent has a tool to carry the children. */
export function assertChildrenAreCarried(
  model: string,
  children: Readonly<Record<string, ParsedMcpChild>> | undefined,
  expose: readonly McpOperationName[],
): void {
  if (children === undefined) return
  const entries = Object.entries(children)
  const declared = entries.map(([relation, child]) => ({ relation, ops: assertOpsAreReadable(model, relation, child.ops) }))
  for (const [relation, child] of entries) assertMaxIsInRange(model, relation, child.max)
  if (declared.length === 0) return
  if (!expose.includes("create") && !expose.includes("update")) {
    throw new Error(`Model "${model}": \`mcp.children\` needs "create" or "update" in \`mcp.expose\`, since nothing else could carry the children.`)
  }
  const needsUpdate = declared.find(({ ops }) => ops.includes("update") || ops.includes("delete"))
  if (needsUpdate !== undefined && !expose.includes("update")) {
    const written = needsUpdate.ops.filter((op) => op !== "create").join(", ")
    throw new Error(
      `Model "${model}": \`mcp.children.${needsUpdate.relation}\` lists ${written}, which are written through the parent's update tool, ` +
        `but the model does not expose update. Add "update" to \`mcp.expose\` or drop them from \`ops\`.`,
    )
  }
}

/** The names of the child's fields that are a `RelatedTo` pointing at `parent`, in declaration order. */
export function backReferences(child: Meta, parent: string): string[] {
  return Object.entries(objectAt(child, "fields") ?? {})
    .filter(([, meta]) => objectAt(meta)?.["kind"] === "relation" && objectAt(meta)?.["cardinality"] === "belongsTo" && objectAt(meta)?.["target"] === parent)
    .map(([name]) => name)
}

/** The child's foreign key columns for the relation field `back`, or none when it is not one. */
export function foreignKeyColumns(child: Meta, back: string): string[] {
  const meta = objectAt(child, "fields", back)
  const column = meta === undefined ? null : columnNameOf(back, meta)
  return column === null ? [] : [column]
}

/** The parent's key columns a child's foreign key points at. */
export function referencedColumns(parent: Meta): string[] {
  return [primaryKeyColumn(objectAt(parent, "fields"))]
}

function modelNameOf(model: Meta): string {
  return typeof model["name"] === "string" ? model["name"] : ""
}

function mcpOf(model: Meta): Meta | undefined {
  return objectAt(model, "annotations", "platform", "mcp")
}

function relationIn(parent: Meta, relation: string): Meta | undefined {
  return objectAt(parent, "fields", relation)
}

function assertIsHasMany(parent: Meta, relation: string): string {
  const name = modelNameOf(parent)
  const meta = relationIn(parent, relation)
  if (meta === undefined) {
    const example = Object.entries(objectAt(parent, "fields") ?? {}).find(([, field]) => objectAt(field)?.["cardinality"] === "hasMany")?.[0]
    const hint = example === undefined ? "Key it by a HasMany field of the model." : `Key it by a HasMany field such as "${example}".`
    throw new Error(`Model "${name}": \`mcp.children\` names "${relation}", which is not a field of the model. ${hint}`)
  }
  if (meta["kind"] !== "relation" || meta["cardinality"] !== "hasMany" || typeof meta["target"] !== "string") {
    throw new Error(`Model "${name}": \`mcp.children\` names "${relation}", which is not a HasMany relation. Only HasMany children can be written through the parent.`)
  }
  return meta["target"]
}

function pickBackReference(parent: string, relation: string, child: Meta, via: string | undefined): string {
  const candidates = backReferences(child, parent)
  const where = `Model "${parent}": \`mcp.children.${relation}\``
  const childName = modelNameOf(child)
  if (candidates.length === 0) {
    throw new Error(`${where} needs "${childName}" to have a RelatedTo field pointing back to "${parent}", and it has none.`)
  }
  if (via !== undefined) {
    if (candidates.includes(via)) return via
    throw new Error(`${where.slice(0, -1)}.via\` is "${via}", which is not a RelatedTo field of "${childName}" pointing at "${parent}" (${candidates.join(", ")}).`)
  }
  if (candidates.length > 1) {
    throw new Error(`${where} is ambiguous: "${childName}" has ${candidates.length} RelatedTo fields pointing at "${parent}" (${candidates.join(", ")}). Name one with \`via\`.`)
  }
  return candidates[0] ?? ""
}

function assertChildExposes(parent: string, relation: string, child: Meta, ops: readonly ChildOperation[]): void {
  const where = `Model "${parent}": \`mcp.children.${relation}\``
  const childName = modelNameOf(child)
  const mcp = mcpOf(child)
  if (mcp === undefined) {
    throw new Error(`${where} writes "${childName}", which has no \`mcp\` block. Give it one that exposes ${ops.join(", ")}.`)
  }
  const exposed: readonly string[] = operationsOf(mcp)
  const missing = ops.filter((op) => !exposed.includes(op))
  if (missing.length > 0) {
    throw new Error(`${where} lists ${missing.join(", ")}, but "${childName}" does not expose them in \`mcp.expose\`. Expose them there or drop them from \`ops\`.`)
  }
  if (mcp["children"] !== undefined) {
    throw new Error(`${where} writes "${childName}", which declares \`mcp.children\` itself. Nesting goes one level; drop it from "${childName}".`)
  }
}

function assertChildKeepsNoDrafts(parent: string, relation: string, child: Meta): void {
  if (!keepsDrafts(child)) return
  throw new Error(
    `Model "${parent}": \`mcp.children.${relation}\` writes "${modelNameOf(child)}", which keeps drafts, and a draft cannot be written under a parent. ` +
      `Use \`versions: { drafts: false }\` on it or drop the relation from \`children\`.`,
  )
}

function assertParentKeepsNoDrafts(parent: Meta): void {
  if (!keepsDrafts(parent)) return
  throw new Error(
    `Model "${modelNameOf(parent)}": \`mcp.children\` cannot be used on a model that keeps drafts: a draft holds no children. ` +
      "Use `versions: { drafts: false }` or drop `children`.",
  )
}

function assertRelationIsServable(models: readonly Meta[], parent: Meta, relation: string, declared: Meta): void {
  const name = modelNameOf(parent)
  const target = assertIsHasMany(parent, relation)
  const child = models.find((model) => modelNameOf(model) === target)
  if (child === undefined) throw new Error(`Model "${name}": \`mcp.children.${relation}\` points at "${target}", which is not a model of the schema.`)
  const { ops, via } = readChild(declared)
  pickBackReference(name, relation, child, via)
  assertChildExposes(name, relation, child, ops)
  assertChildKeepsNoDrafts(name, relation, child)
}

/** The cross-model pass: every `children` relation against the child model it writes. Refuses the first that cannot work. */
export function assertMcpChildrenAreServable(ast: unknown): void {
  const models = astModels(ast)
  for (const parent of models) {
    const children = objectAt(mcpOf(parent), "children")
    if (children === undefined || Object.keys(children).length === 0) continue
    assertParentKeepsNoDrafts(parent)
    for (const [relation, declared] of Object.entries(children)) {
      assertRelationIsServable(models, parent, relation, objectAt(declared) ?? {})
    }
  }
}
