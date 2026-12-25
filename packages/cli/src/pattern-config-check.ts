import { isJsonObject } from "@supatype/shared"
import type { SupatypeProjectConfig } from "./project-config.js"

/** What a pattern check needs of the extracted schema: each model's name and fields. */
export interface PatternSchema {
  models: ReadonlyArray<{ name: string; fields: Readonly<Record<string, { kind: string } & Record<string, unknown>>> }>
}

type Pattern = NonNullable<NonNullable<SupatypeProjectConfig["admin"]>["patterns"]>[number]

/** One block type a blocks field allows: its name and the names of the fields it declares. */
type BlockShape = ReadonlyMap<string, ReadonlySet<string>>

/** The blocks fields of the schema, keyed `Model.field`, each with the block types it allows. */
function blocksFieldsOf(schema: PatternSchema): Map<string, BlockShape> {
  const out = new Map<string, BlockShape>()
  for (const model of schema.models) {
    for (const [name, field] of Object.entries(model.fields)) {
      if (field.kind !== "blocks") continue
      const defs = Array.isArray(field["blocks"]) ? field["blocks"].filter(isJsonObject) : []
      const shape = new Map<string, ReadonlySet<string>>()
      for (const def of defs) {
        const fields = isJsonObject(def["fields"]) ? Object.keys(def["fields"]) : []
        shape.set(String(def["name"] ?? ""), new Set(fields))
      }
      out.set(`${model.name}.${name}`, shape)
    }
  }
  return out
}

/** The problems with one `fields` target: it names no model or field, or a field that holds no blocks. */
function targetProblem(target: string, schema: PatternSchema, blocksFields: Map<string, BlockShape>): string | undefined {
  if (blocksFields.has(target)) return undefined
  const [modelName, fieldName, ...rest] = target.split(".")
  const model = schema.models.find((m) => m.name === modelName)
  if (rest.length > 0 || fieldName === undefined || fieldName === "") return `"${target}" is not written "Model.field".`
  if (model === undefined) return `"${target}" names no model: there is no model called ${modelName}.`
  if (model.fields[fieldName] === undefined) return `"${target}" names no field: ${modelName} has no field called ${fieldName}.`
  return `"${target}" is not a blocks field, so a pattern cannot be inserted there.`
}

/** The problems with `pattern`'s blocks against one blocks field's block types. */
function blockProblems(pattern: Pattern, target: string, shape: BlockShape): string[] {
  const problems: string[] = []
  for (const block of pattern.blocks) {
    const declared = shape.get(block.type)
    if (declared === undefined) {
      problems.push(`block type "${block.type}" is not one of the types of ${target} (${[...shape.keys()].join(", ")}).`)
      continue
    }
    for (const key of Object.keys(block.data).filter((k) => !declared.has(k))) {
      problems.push(`block "${block.type}" has no field "${key}" (${target} declares ${[...declared].join(", ") || "none"}).`)
    }
  }
  return problems
}

/** The problems with a pattern that names its targets. */
function explicitProblems(pattern: Pattern, targets: readonly string[], schema: PatternSchema, blocksFields: Map<string, BlockShape>): string[] {
  return targets.flatMap((target) => {
    const shape = blocksFields.get(target)
    if (shape === undefined) return [targetProblem(target, schema, blocksFields) ?? ""]
    return blockProblems(pattern, target, shape)
  })
}

/** The problems with a pattern that names none: some blocks field must hold every one of its types and fields. */
function implicitProblems(pattern: Pattern, blocksFields: Map<string, BlockShape>): string[] {
  if (blocksFields.size === 0) return ["the schema has no blocks field to offer it on."]
  const attempts = [...blocksFields].map(([target, shape]) => ({ target, problems: blockProblems(pattern, target, shape) }))
  if (attempts.some((a) => a.problems.length === 0)) return []
  const unknownEverywhere = pattern.blocks.filter((b) => ![...blocksFields.values()].some((s) => s.has(b.type)))
  if (unknownEverywhere.length > 0) return unknownEverywhere.map((b) => `block type "${b.type}" is not declared by any blocks field.`)
  return [
    "no blocks field allows all of its blocks:",
    ...attempts.flatMap((a) => a.problems.map((p) => `  ${a.target}: ${p}`)),
  ]
}

function problemsOf(pattern: Pattern, schema: PatternSchema, blocksFields: Map<string, BlockShape>): string[] {
  if (pattern.blocks.length === 0) return ["it has no blocks, so there is nothing to insert."]
  const targets = pattern.fields
  return targets === undefined || targets.length === 0
    ? implicitProblems(pattern, blocksFields)
    : explicitProblems(pattern, targets, schema, blocksFields)
}

/**
 * The problems with `admin.patterns`, one line each and naming the pattern, so a push can refuse
 * before a pattern reaches Studio and fails there. A pattern is refused when it repeats another's
 * name, has no blocks, names a block type or a field of a block that does not exist, or targets
 * something that is not a blocks field. Empty when every pattern is sound.
 */
export function patternProblems(config: SupatypeProjectConfig, schema: PatternSchema): string[] {
  const patterns = config.admin?.patterns ?? []
  if (patterns.length === 0) return []
  const blocksFields = blocksFieldsOf(schema)
  const seen = new Set<string>()
  return patterns.flatMap((pattern) => {
    const duplicate = seen.has(pattern.name)
    seen.add(pattern.name)
    const own = duplicate ? ["another pattern already has this name."] : []
    return [...own, ...problemsOf(pattern, schema, blocksFields)].map((p) => `Pattern "${pattern.name}": ${p}`)
  })
}
