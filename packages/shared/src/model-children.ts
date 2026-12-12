/**
 * A model's `children` as the route manifest lists them: the relations written together with the
 * parent, each with the child's table, its foreign key back to the parent and what may be done to it.
 * Shared so Supatype Cloud reads the same children from a stored schema AST as the CLI does, and
 * the nested write route on either sees the same relations.
 *
 * Read only: the push has already refused a `children` entry that cannot be served, so an entry
 * whose child or back reference is missing is left out rather than refused here.
 */
import { objectAt, primaryKeyColumns } from "./ast-read.js"
import { CHILD_OPERATIONS, MAX_CHILDREN, type ChildKind, type ChildOperation, type ManifestChild } from "./manifest-maps.js"
import { columnNamesOf, resolveTableName } from "./model-columns.js"

type Meta = Record<string, unknown>

/** One `children` entry as declared: the child operations it names, and `max` and `via` only when written. */
export interface ChildDeclaration {
  ops: ChildOperation[]
  max?: number
  via?: string
}

function isChildOperation(name: unknown): name is ChildOperation {
  return typeof name === "string" && (CHILD_OPERATIONS as readonly string[]).includes(name)
}

/**
 * One `children` entry as declared, read from a raw AST object or a parsed one: the ops it names
 * that are child operations, and `max` and `via` only when written. The one place these are read.
 */
export function readChild(declared: unknown): ChildDeclaration {
  const entry = objectAt(declared) ?? {}
  const ops = entry["ops"]
  const max = entry["max"]
  const via = entry["via"]
  return {
    ops: Array.isArray(ops) ? ops.filter(isChildOperation) : [],
    ...(typeof max === "number" && { max }),
    ...(typeof via === "string" && { via }),
  }
}

/** The relations a model declares in `children`, as the AST carries them. */
export function childrenOf(model: Meta): Meta | undefined {
  return objectAt(model, "annotations", "platform", "children")
}

/** The names of the child's fields that are a `RelatedTo` pointing at `parent`, in declaration order. */
export function backReferences(child: Meta, parent: string): string[] {
  return Object.entries(objectAt(child, "fields") ?? {})
    .filter(([, meta]) => objectAt(meta)?.["kind"] === "relation" && objectAt(meta)?.["cardinality"] === "belongsTo" && objectAt(meta)?.["target"] === parent)
    .map(([name]) => name)
}

function isChildKind(cardinality: unknown): cardinality is ChildKind {
  return cardinality === "hasMany" || cardinality === "hasOne"
}

/** The kind of a parent's `children` relation, or none when it is not one that can carry children. */
export function childKindOf(parent: Meta, relation: string): ChildKind | undefined {
  const cardinality = objectAt(parent, "fields", relation)?.["cardinality"]
  return isChildKind(cardinality) ? cardinality : undefined
}

/** The child's foreign key columns for its relation field `back`, or none when it has no such field. */
function backReferenceColumns(child: Meta, back: string): string[] {
  const meta = objectAt(child, "fields", back)
  return meta === undefined ? [] : columnNamesOf(back, meta)
}

/** One `children` relation as the manifest lists it, or none when its child or back reference is missing. */
function childEntry(models: readonly Meta[], parent: Meta, relation: string, declared: unknown, schema: string): ManifestChild | undefined {
  const child = models.find((model) => model["name"] === objectAt(parent, "fields", relation)?.["target"])
  if (child === undefined) return undefined
  const { ops, max, via } = readChild(declared)
  const back = via ?? backReferences(child, String(parent["name"]))[0]
  const kind = childKindOf(parent, relation)
  if (back === undefined || kind === undefined) return undefined
  return {
    field: relation,
    kind,
    table: resolveTableName(child),
    schema,
    foreign_key: backReferenceColumns(child, back),
    references: primaryKeyColumns(objectAt(parent, "fields")),
    ops,
    max: kind === "hasOne" ? 1 : (max ?? MAX_CHILDREN),
  }
}

/** The relations a model declares in `children`, as the manifest lists them. Empty when it declares none. */
export function childEntries(models: readonly Meta[], parent: Meta, schema: string): ManifestChild[] {
  return Object.entries(childrenOf(parent) ?? {}).flatMap(([relation, declared]) => childEntry(models, parent, relation, declared, schema) ?? [])
}
