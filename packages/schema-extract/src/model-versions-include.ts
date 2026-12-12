/**
 * The checks on `versions.include` (the relations whose rows are part of each version of a record,
 * write rules plan section 4.5) and on `versions.labels`, which like `include` needs `drafts: false`.
 *
 * Needs the child models beside the parent, so it runs once every model is extracted. Every message
 * names the model and the relation, and says what to change.
 */
import { astModels, isNonEmptyObject, objectAt } from "./ast-read.js"
import { childKindOf, modelNameOf } from "./model-mcp-children.js"
import { keepsDrafts } from "./model-versioning.js"

type Meta = Record<string, unknown>

/** The relation names a model's `versions` lists in `include`, as the AST carries them. */
export function versionsIncludeOf(model: Meta): string[] {
  const include = objectAt(model, "options", "versions")?.["include"]
  return Array.isArray(include) ? include.filter((name): name is string => typeof name === "string") : []
}

/** The child's columns that carry a per-column rule (`access.fields`). The engine refuses any, as it does on a versioned model. */
function columnsWithReadRules(child: Meta): string[] {
  const fields = objectAt(child, "annotations", "platform", "access", "fields")
  return isNonEmptyObject(fields) ? Object.keys(fields) : []
}

function assertIsChildRelation(model: Meta, relation: string): string {
  const where = `Model "${modelNameOf(model)}": \`versions.include\` names "${relation}", which is not`
  const field = objectAt(model, "fields", relation)
  if (field === undefined) throw new Error(`${where} a field of the model.`)
  const kind = childKindOf(model, relation)
  if (kind === undefined || typeof field["target"] !== "string") {
    throw new Error(`${where} a HasMany or HasOne relation of the model. Only the rows that belong to a record can be part of its versions.`)
  }
  return field["target"]
}

function assertChildHasNoReadRules(model: Meta, relation: string, child: Meta): void {
  const masked = columnsWithReadRules(child)
  if (masked.length === 0) return
  throw new Error(
    `Model "${modelNameOf(model)}": \`versions.include\` names "${relation}", whose model "${modelNameOf(child)}" has per-column read rules on ` +
      `${masked.map((column) => `\`${column}\``).join(", ")}. A snapshot is opaque JSONB, so the rules cannot be enforced inside it. ` +
      "Drop the relation from `include`, or the rules from the model.",
  )
}

/** A model's row-level read rule as the AST carries it, or undefined when it declares none. */
function readRuleOf(model: Meta): unknown {
  return objectAt(model, "annotations", "platform", "access")?.["read"]
}

/** Structural equality of two parsed rules: same variants, fields and operands, arrays in the same order; the order of an object's keys does not matter. */
function sameRule(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameRule(item, b[index]))
  }
  const left = objectAt(a)
  const right = objectAt(b)
  if (left === undefined || right === undefined) return a === b
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && sameRule(left[key], right[key]))
}

/** The opening every include refusal shares, as the engine words it. */
function refusalOf(model: Meta, relation: string, why: string): Error {
  return new Error(`Model '${modelNameOf(model)}': \`versions.include\` names '${relation}', ${why}. Nothing was applied.`)
}

/** A version is read by whoever may read its record, so a child whose rows another rule governs cannot be part of it. */
function assertChildIsReadByTheSameRule(model: Meta, relation: string, child: Meta): void {
  if (sameRule(readRuleOf(model), readRuleOf(child))) return
  throw refusalOf(
    model,
    relation,
    "whose model's read rule is not this model's: a version is read by whoever may read the record, so the rows it holds must be read by the same rule",
  )
}

/** One way a read rule reads the row it guards: a column by name, or `Owner<field>`, whose column each model resolves for itself. */
type RowRead = { readonly column: string } | { readonly owner: string }

function pushName(value: unknown, read: (name: string) => RowRead, out: RowRead[]): void {
  if (typeof value === "string") out.push(read(value))
}

/** Every way `rule` reads the row it guards. A `Rows` source's filter is not among them: it reads its own table. */
function rowReads(rule: unknown, out: RowRead[] = []): RowRead[] {
  const node = objectAt(rule)
  switch (node?.["type"]) {
    case "owner":
      pushName(node["field"], (owner) => ({ owner }), out)
      break
    case "matches":
    case "in":
    case "memberOf":
      pushName(node["column"], (column) => ({ column }), out)
      break
    case "compare":
      operandReads(node["left"], out)
      operandReads(node["right"], out)
      break
    case "nullCheck":
      operandReads(node["operand"], out)
      break
    case "any":
    case "all":
      for (const inner of Array.isArray(node["rules"]) ? node["rules"] : []) rowReads(inner, out)
      break
    case "not":
      rowReads(node["rule"], out)
      break
  }
  return out
}

/** [`rowReads`] for one operand. A channel's `param` has no place in a model's rule, so it is taken for a column and refused. */
function operandReads(operand: unknown, out: RowRead[]): void {
  const node = objectAt(operand)
  switch (node?.["kind"]) {
    case "column":
    case "param":
      pushName(node["name"], (column) => ({ column }), out)
      break
    case "length":
    case "itemCount":
      pushName(node["column"], (column) => ({ column }), out)
      break
    case "after":
    case "before":
      operandReads(node["base"], out)
      break
  }
}

/** The column `Owner<field>` reads on `model`: `id`, a relation's link column, or the field's own column. */
function ownerColumnOf(model: Meta, field: string): string {
  if (field === "id") return "id"
  const meta = objectAt(model, "fields", field)
  const link = objectAt(meta, "annotations", "db")?.["foreignKey"]
  if (meta?.["kind"] === "relation" && typeof link === "string") return link
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

/** Whether a field's value is fixed once its row exists: marked so, a `createdBy` stamp, or an inherited link. */
function isImmutable(meta: Record<string, unknown> | undefined): boolean {
  const db = objectAt(meta, "annotations", "db")
  return db?.["immutable"] === true || db?.["stamp"] === "createdBy" || db?.["inheritFrom"] !== undefined
}

/** The child's column holding the record's key, as the engine finds it: the one the relation names, else the child's only RelatedTo back. */
function includeLinkOf(model: Meta, relation: string, child: Meta): string | undefined {
  const links = Object.values(objectAt(child, "fields") ?? {})
    .map((meta) => objectAt(meta))
    .filter((meta) => meta?.["cardinality"] === "belongsTo" && meta["target"] === modelNameOf(model))
    .map((meta) => objectAt(meta, "annotations", "db")?.["foreignKey"])
    .filter((column): column is string => typeof column === "string")
  const named = objectAt(model, "fields", relation)?.["foreignKey"]
  if (typeof named === "string") return links.includes(named) ? named : undefined
  return links.length === 1 ? links[0] : undefined
}

/** The field of `child` that copies `childColumn` from `model`'s `parentColumn` by `inheritFrom` through the include's `link`. */
function copyingField(model: Meta, child: Meta, link: string | undefined, columns: { child: string; parent: string }): string | undefined {
  const fields = objectAt(child, "fields") ?? {}
  return Object.keys(fields).find((name) => {
    const db = objectAt(fields[name], "annotations", "db")
    const source = typeof db?.["inheritFrom"] === "string" ? objectAt(fields[db["inheritFrom"]], "annotations", "db") : undefined
    const parentLink = objectAt(model, "fields", name, "annotations", "db")?.["foreignKey"]
    return db?.["foreignKey"] === columns.child && source?.["foreignKey"] === link && parentLink === columns.parent
  })
}

/** Why the child's value behind `read` may differ from the record's, if it may. */
function notTheRecords(model: Meta, child: Meta, link: string | undefined, read: RowRead): string | undefined {
  let childColumn: string
  let parentColumn: string
  if ("owner" in read) {
    const target = (m: Meta) => objectAt(m, "fields", read.owner)?.["target"]
    if (target(model) !== target(child)) return `whose read rule \`Owner<'${read.owner}'>\` is owned through another model than this model's`
    childColumn = ownerColumnOf(child, read.owner)
    parentColumn = ownerColumnOf(model, read.owner)
  } else {
    childColumn = read.column
    parentColumn = read.column
  }
  const field = copyingField(model, child, link, { child: childColumn, parent: parentColumn })
  if (field === undefined) {
    return (
      `whose read rule reads column "${childColumn}" of each row, which is not copied from this model's "${parentColumn}" by \`inheritFrom\` ` +
      "on the relation back to it: a version is read by whoever may read the record, so every row it holds must be readable by the same readers"
    )
  }
  if (isImmutable(objectAt(model, "fields", field))) return undefined
  return (
    `whose read rule reads column "${childColumn}", copied from this model's "${parentColumn}", which is not immutable: a record moved after its rows ` +
    `copied it would hold rows its new readers cannot read. Mark '${field}' on '${modelNameOf(model)}' \`Immutable\``
  )
}

/** Each column the shared read rule reads on a child row must hold the record's value for good, so the rule answers the same for both. */
function assertChildRowsHaveTheRecordsReaders(model: Meta, relation: string, child: Meta): void {
  const link = includeLinkOf(model, relation, child)
  for (const read of rowReads(readRuleOf(child))) {
    const why = notTheRecords(model, child, link, read)
    if (why !== undefined) throw refusalOf(model, relation, why)
  }
}

function assertIncludeIsServable(models: readonly Meta[], model: Meta, relation: string): void {
  const target = assertIsChildRelation(model, relation)
  const child = models.find((candidate) => modelNameOf(candidate) === target)
  if (child === undefined) {
    throw new Error(`Model "${modelNameOf(model)}": \`versions.include\` names "${relation}", which points at "${target}", which is not a model of the schema.`)
  }
  assertChildHasNoReadRules(model, relation, child)
  assertChildIsReadByTheSameRule(model, relation, child)
  assertChildRowsHaveTheRecordsReaders(model, relation, child)
}

function assertOptionKeepsNoDrafts(model: Meta, option: "include" | "labels", why: string): void {
  if (!keepsDrafts(model)) return
  throw new Error(`Model "${modelNameOf(model)}": \`versions.${option}\` cannot be used while the model keeps drafts: ${why}. Use \`drafts: false\`.`)
}

/** Every model's `versions.include` against the child models it names. Refuses the first that cannot work. */
export function assertVersionIncludesAreServable(ast: unknown): void {
  const models = astModels(ast)
  for (const model of models) {
    const include = versionsIncludeOf(model)
    if (objectAt(model, "options", "versions")?.["labels"] !== undefined) {
      assertOptionKeepsNoDrafts(model, "labels", "a draft has no label until it is published")
    }
    if (include.length === 0) continue
    assertOptionKeepsNoDrafts(model, "include", "a draft holds no children")
    for (const relation of include) assertIncludeIsServable(models, model, relation)
  }
}
