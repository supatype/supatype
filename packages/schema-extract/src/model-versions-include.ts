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

/** The child's columns that carry a per-column read rule (`access.fields`), which a snapshot could not enforce. */
function columnsWithReadRules(child: Meta): string[] {
  const fields = objectAt(child, "annotations", "platform", "access", "fields")
  if (!isNonEmptyObject(fields)) return []
  return Object.entries(fields)
    .filter(([, rules]) => objectAt(rules)?.["read"] !== undefined)
    .map(([column]) => column)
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

/** A version is read by whoever may read its record, so a child whose rows another rule governs cannot be part of it. */
function assertChildIsReadByTheSameRule(model: Meta, relation: string, child: Meta): void {
  if (sameRule(readRuleOf(model), readRuleOf(child))) return
  throw new Error(
    `Model '${modelNameOf(model)}': \`versions.include\` names '${relation}', whose model's read rule is not this model's: ` +
      "a version is read by whoever may read the record, so the rows it holds must be read by the same rule. Nothing was applied.",
  )
}

function assertIncludeIsServable(models: readonly Meta[], model: Meta, relation: string): void {
  const target = assertIsChildRelation(model, relation)
  const child = models.find((candidate) => modelNameOf(candidate) === target)
  if (child === undefined) {
    throw new Error(`Model "${modelNameOf(model)}": \`versions.include\` names "${relation}", which points at "${target}", which is not a model of the schema.`)
  }
  assertChildHasNoReadRules(model, relation, child)
  assertChildIsReadByTheSameRule(model, relation, child)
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
