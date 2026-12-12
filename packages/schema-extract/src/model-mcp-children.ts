/**
 * The checks on a model's `children`: the relations that may be written together with the parent,
 * by a form, the client or, when `mcp.children` is true, an agent through the parent's tools (app MCP
 * phase 4, spec 3.1; nested child forms plan, section 7.1).
 *
 * Two passes, because some refusals need only the parent's own declaration and the rest need the
 * child model beside it. Every message names the parent, the relation and the fix.
 */
import { astModels, objectAt, primaryKeyColumns } from "./ast-read.js"
import { columnNamesOf } from "./augmentation-generator.js"
import { operationsOf } from "./mcp-app-manifest.js"
import { keepsDrafts } from "./model-versioning.js"
import { CHILD_OPERATIONS, MAX_CHILDREN, withArticle, type ChildOperation } from "@supatype/shared"
import type { McpOperationName, ParsedMcpChild, ParsedModelChildren, ParsedModelMcp } from "./model-mcp.js"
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
    throw new Error(`${where} names "${unknown}", which is not ${withArticle(wording.kind)} (${allowed.join(", ")}).`)
  }
  return listed.filter(isAllowed)
}

/**
 * One `children` entry as declared, read from a raw AST object or a parsed one: the ops it names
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
  const setting = `\`children.${relation}`
  if (ops === undefined) {
    throw new Error(`Model "${model}": ${setting}\` needs \`ops\`, a tuple of what may be done to these children with the parent, such as ["create", "update"].`)
  }
  return assertNamesFrom(`Model "${model}": ${setting}.ops\``, ops, CHILD_OPERATIONS, { kind: "child operation" })
}

function assertMaxIsInRange(model: string, relation: string, max: number | undefined): void {
  if (max === undefined || (Number.isInteger(max) && max >= 1 && max <= MAX_CHILDREN)) return
  throw new Error(`Model "${model}": \`children.${relation}.max\` must be a whole number from 1 to ${MAX_CHILDREN}.`)
}

/**
 * The parent-side checks on what the model declares: ops and max read cleanly. Gives the entries as
 * the AST carries them, the ops checked and `max` and `via` only when written.
 */
export function assertChildrenAreValid(model: string, children: Readonly<Record<string, ParsedMcpChild>>): Record<string, ModelMcpChildAst> {
  const entries = Object.entries(children)
  for (const [relation, child] of entries) assertOpsAreReadable(model, relation, child.ops)
  for (const [relation, child] of entries) assertMaxIsInRange(model, relation, child.max)
  return Object.fromEntries(entries.map(([relation, child]) => [relation, readChild(child)]))
}

/** The parent-side checks for the MCP tools: the parent has a tool to carry the children it declares. */
export function assertChildrenAreCarried(
  model: string,
  children: Readonly<Record<string, ModelMcpChildAst>>,
  expose: readonly McpOperationName[],
): void {
  const declared = Object.entries(children).map(([relation, child]) => ({ relation, ops: child.ops }))
  if (declared.length === 0) return
  if (!expose.includes("create") && !expose.includes("update")) {
    throw new Error(`Model "${model}": \`mcp.children\` needs "create" or "update" in \`mcp.expose\`, since nothing else could carry the children.`)
  }
  const needsUpdate = declared.find(({ ops }) => ops.includes("update") || ops.includes("delete"))
  if (needsUpdate !== undefined && !expose.includes("update")) {
    const written = needsUpdate.ops.filter((op) => op !== "create").join(", ")
    throw new Error(
      `Model "${model}": \`children.${needsUpdate.relation}\` lists ${written}, which are written through the parent's update tool, ` +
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
  return meta === undefined ? [] : columnNamesOf(back, meta)
}

/** The parent's key columns a child's foreign key points at. */
export function referencedColumns(parent: Meta): string[] {
  return primaryKeyColumns(objectAt(parent, "fields"))
}

/** The model's declared name, or an empty string when the entry has none. */
export function modelNameOf(model: Meta): string {
  return typeof model["name"] === "string" ? model["name"] : ""
}

function mcpOf(model: Meta): Meta | undefined {
  return objectAt(model, "annotations", "platform", "mcp")
}

/** The relations a model declares in `children`, as the AST carries them. */
export function childrenOf(model: Meta): Meta | undefined {
  return objectAt(model, "annotations", "platform", "children")
}

function relationIn(parent: Meta, relation: string): Meta | undefined {
  return objectAt(parent, "fields", relation)
}

/** How a `children` relation is declared on the parent: a list of rows, or one detail row. */
export type ChildKind = "hasMany" | "hasOne"

function isChildKind(cardinality: unknown): cardinality is ChildKind {
  return cardinality === "hasMany" || cardinality === "hasOne"
}

/** The kind of a parent's `children` relation, or none when it is not one that can carry children. */
export function childKindOf(parent: Meta, relation: string): ChildKind | undefined {
  const cardinality = relationIn(parent, relation)?.["cardinality"]
  return isChildKind(cardinality) ? cardinality : undefined
}

function assertIsChildRelation(parent: Meta, relation: string): { target: string; kind: ChildKind } {
  const name = modelNameOf(parent)
  const meta = relationIn(parent, relation)
  if (meta === undefined) {
    const example = Object.keys(objectAt(parent, "fields") ?? {}).find((field) => childKindOf(parent, field) !== undefined)
    const hint = example === undefined ? "Key it by a HasMany or HasOne field of the model." : `Key it by a HasMany or HasOne field such as "${example}".`
    throw new Error(`Model "${name}": \`children\` names "${relation}", which is not a field of the model. ${hint}`)
  }
  const kind = childKindOf(parent, relation)
  if (meta["kind"] !== "relation" || kind === undefined || typeof meta["target"] !== "string") {
    throw new Error(`Model "${name}": \`children\` names "${relation}", which is not a HasMany or HasOne relation. Only those can be written through the parent.`)
  }
  return { target: meta["target"], kind }
}

/** A has-one child is one row: it is created or updated, never deleted separately, and has nothing to cap. */
function assertHasOneEntryIsServable(parent: string, relation: string, declared: unknown): void {
  const { ops, max } = readChild(declared)
  const where = `Model "${parent}": \`children.${relation}\``
  if (ops.includes("delete")) {
    throw new Error(`${where} is a HasOne relation, so its ops are create and update, not delete. A detail row goes with its parent.`)
  }
  if (max !== undefined) {
    throw new Error(`${where.slice(0, -1)}.max\` does not apply to a HasOne relation: it is one row. Drop it.`)
  }
}

function pickBackReference(parent: string, relation: string, child: Meta, via: string | undefined): string {
  const candidates = backReferences(child, parent)
  const where = `Model "${parent}": \`children.${relation}\``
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

/** Nesting goes one level: a child cannot declare `children` of its own. */
function assertChildDeclaresNone(where: string, child: Meta): void {
  if (childrenOf(child) === undefined) return
  const childName = modelNameOf(child)
  throw new Error(`${where} writes "${childName}", which declares \`children\` itself. Nesting goes one level; drop it from "${childName}".`)
}

/** What the MCP tools need of the child, checked only for a parent whose `mcp.children` is true. */
function assertChildExposes(parent: string, relation: string, child: Meta, ops: readonly ChildOperation[]): void {
  const where = `Model "${parent}": \`children.${relation}\` writes "${modelNameOf(child)}", and \`mcp.children\` is true, so the MCP tools carry it, but`
  const childName = modelNameOf(child)
  const mcp = mcpOf(child)
  if (mcp === undefined) {
    throw new Error(`${where} "${childName}" has no \`mcp\` block. Give it one that exposes ${ops.join(", ")}, or drop \`mcp.children\`.`)
  }
  const exposed: readonly string[] = operationsOf(mcp)
  const missing = ops.filter((op) => !exposed.includes(op))
  if (missing.length > 0) {
    throw new Error(`${where} "${childName}" does not expose ${missing.join(", ")} in \`mcp.expose\`. Expose them there or drop them from \`ops\`.`)
  }
}

function assertChildKeepsNoDrafts(parent: string, relation: string, child: Meta): void {
  if (!keepsDrafts(child)) return
  throw new Error(
    `Model "${parent}": \`children.${relation}\` writes "${modelNameOf(child)}", which keeps drafts, and a draft cannot be written under a parent. ` +
      "Use `versions: { drafts: false }` on it or drop the relation from `children`.",
  )
}

function assertParentKeepsNoDrafts(parent: Meta): void {
  if (!keepsDrafts(parent)) return
  throw new Error(
    `Model "${modelNameOf(parent)}": \`children\` cannot be used on a model that keeps drafts: a draft holds no children. ` +
      "Use `versions: { drafts: false }` or drop `children`.",
  )
}

function assertRelationIsServable(models: readonly Meta[], parent: Meta, relation: string, declared: Meta): void {
  const name = modelNameOf(parent)
  const { target, kind } = assertIsChildRelation(parent, relation)
  const child = models.find((model) => modelNameOf(model) === target)
  if (child === undefined) throw new Error(`Model "${name}": \`children.${relation}\` points at "${target}", which is not a model of the schema.`)
  const { ops, via } = readChild(declared)
  if (kind === "hasOne") assertHasOneEntryIsServable(name, relation, declared)
  pickBackReference(name, relation, child, via)
  assertChildDeclaresNone(`Model "${name}": \`children.${relation}\``, child)
  assertChildKeepsNoDrafts(name, relation, child)
  if (mcpOf(parent)?.["children"] === true) assertMcpCarries(name, relation, kind, child, ops)
}

/** The MCP tools carry lists of children; a has-one detail row is written through the nested route only. */
function assertMcpCarries(parent: string, relation: string, kind: ChildKind, child: Meta, ops: readonly ChildOperation[]): void {
  if (kind === "hasOne") {
    throw new Error(
      `Model "${parent}": \`children.${relation}\` is a HasOne relation, and \`mcp.children\` is true, but the MCP tools carry HasMany relations only. ` +
        "Drop `mcp.children`, or move the detail row out of `children`.",
    )
  }
  assertChildExposes(parent, relation, child, ops)
}

/** The cross-model pass: every `children` relation against the child model it writes. Refuses the first that cannot work. */
export function assertChildrenAreServable(ast: unknown): void {
  const models = astModels(ast)
  for (const parent of models) {
    const children = childrenOf(parent)
    if (children === undefined || Object.keys(children).length === 0) continue
    assertParentKeepsNoDrafts(parent)
    for (const [relation, declared] of Object.entries(children)) {
      assertRelationIsServable(models, parent, relation, objectAt(declared) ?? {})
    }
  }
}

/** What a model's `children` and `mcp` come to once the deprecated form of `mcp.children` is read as the new one. */
export interface ResolvedChildren {
  /** The model's `children`, checked, as the AST carries them. Absent when it declares none. */
  children?: Record<string, ModelMcpChildAst>
  /** The `mcp` block with `children` as `true` or absent, never the object form. */
  mcp: ParsedModelMcp | undefined
}

function assertChildrenAreReadable(model: string, declared: ParsedModelChildren | undefined): void {
  const setting = declared?.unreadable?.[0]
  if (setting === undefined) return
  throw new Error(
    `Model "${model}": \`${setting}\` could not be read. Write it as a literal, as in the docs, so what is written with the parent is exactly what you declared.`,
  )
}

/** The deprecated object form of `mcp.children`, said once per model that still uses it. */
function legacyWarning(model: string): string {
  return (
    `Model "${model}": \`mcp.children\` as an object is deprecated and will be removed in the next release. ` +
    "It was read as `children` on the model plus `mcp: { children: true }`. Move the object to `children` and set `mcp.children` to `true`."
  )
}

/** The `mcp` block with `children` as `true` when `on`, and without it otherwise: never the object form. */
function withChildrenFlag(mcp: ParsedModelMcp, on: boolean): ParsedModelMcp {
  const { children: _declared, ...rest } = mcp
  return on ? { ...rest, children: true } : rest
}

/**
 * Read a model's `children` and `mcp.children` together. The object form of `mcp.children` is read
 * as `children` plus `mcp.children: true`, with a warning naming the model; both forms on one model,
 * and `mcp.children: true` with nothing declared in `children`, are refused.
 */
export function resolveModelChildren(
  model: string,
  declared: ParsedModelChildren | undefined,
  mcp: ParsedModelMcp | undefined,
  warnings: string[],
): ResolvedChildren {
  assertChildrenAreReadable(model, declared)
  const legacy = typeof mcp?.children === "object" ? mcp.children : undefined
  if (legacy !== undefined && declared?.children !== undefined) {
    throw new Error(
      `Model "${model}": declares \`children\` and the object form of \`mcp.children\`. Keep the relations in \`children\` and set \`mcp.children\` to \`true\`.`,
    )
  }
  if (legacy !== undefined) warnings.push(legacyWarning(model))
  const source = legacy ?? declared?.children
  const children = source === undefined ? undefined : assertChildrenAreValid(model, source)
  const declaresAny = children !== undefined && Object.keys(children).length > 0
  if (mcp?.children === true && !declaresAny) {
    throw new Error(`Model "${model}": \`mcp.children\` is true but the model declares no \`children\` for the tools to carry. Declare them in \`children\` or drop \`mcp.children\`.`)
  }
  return {
    ...(declaresAny && { children }),
    mcp: mcp === undefined ? undefined : withChildrenFlag(mcp, declaresAny && mcp.children !== undefined),
  }
}
