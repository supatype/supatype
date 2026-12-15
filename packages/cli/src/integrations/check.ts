/**
 * The checks a push runs on the models that are fed by an integration (build contract 1.5 step 4).
 *
 * Each failure names the model and what to change, and fails the push. They sit here and not in the
 * extractor because they compare the model with the project's integration definitions, which the
 * extractor never sees. The extractor adds no index (decision 6): the author declares the unique
 * index the processor's upsert needs, and a missing one is refused here.
 */
import { astModels, columnFieldsOf, isJsonObject, keptName, objectAt } from "@supatype/shared"
import { manifestErasure } from "@supatype/schema-extract/model-erasure"
import { listingPageProblem } from "@supatype/schema-extract/model-source"
import type { ErasureSpec, IntegrationMap, ShapeChildSpec, ShapeSpec, SourceMap, SourceSpec } from "@supatype/types"

export interface SourceCheckResult {
  /** Each one fails the push. */
  errors: string[]
  /** Reported, never fatal. */
  warnings: string[]
}

/** Thrown by {@link assertSourcesValid}: every problem found, one per line. */
export class SourceCheckError extends Error {
  readonly problems: string[]

  constructor(problems: string[]) {
    super(`The integration sources are not valid:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`)
    this.name = "SourceCheckError"
    this.problems = problems
  }
}

/** What the checks need of one model, read from the extracted AST. */
interface ModelFacts {
  name: string
  /** Column name to field kind. */
  columns: Record<string, string>
  /** The field sets of the model's unique indexes, and of its single-column unique fields. */
  uniqueSets: string[][]
  erasure: ErasureSpec | undefined
}

const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])

/** The columns of a model as name to kind; a relation contributes the column its foreign key names. */
function columnKinds(model: Record<string, unknown>): Record<string, string> {
  const raw = isJsonObject(model["fields"]) ? model["fields"] : {}
  const fields = Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, Record<string, unknown>] => isJsonObject(entry[1])),
  )
  const options = isJsonObject(model["options"]) ? model["options"] : undefined
  const kinds: Record<string, string> = {}
  for (const [name, field] of Object.entries(columnFieldsOf({ fields, options }))) {
    const foreignKey = objectAt(field, "annotations", "db")?.["foreignKey"]
    kinds[typeof foreignKey === "string" ? foreignKey : name] = String(field["kind"])
  }
  return kinds
}

/** Every set of columns the model holds unique: its unique indexes, its unique fields and its primary key. */
function uniqueSetsOf(model: Record<string, unknown>): string[][] {
  const indexes = objectAt(model, "annotations", "db")?.["indexes"]
  const fromIndexes = (Array.isArray(indexes) ? indexes : []).filter(isJsonObject).filter((index) => index["unique"] === true).map((index) => asStrings(index["fields"]))
  const fields = isJsonObject(model["fields"]) ? Object.entries(model["fields"]) : []
  const single = fields.filter(([, field]) => isJsonObject(field) && (field["primaryKey"] === true || objectAt(field, "annotations", "db")?.["unique"] === true))
  return [...fromIndexes, ...single.map(([name]) => [name])]
}

/** The models of `ast` by table, as the `sources` map keys them; each model's erasure is the manifest's. */
function factsByTable(ast: unknown): Map<string, ModelFacts> {
  const facts = new Map<string, ModelFacts>()
  const erasure = manifestErasure(ast)
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    if (typeof table !== "string") continue
    const name = typeof model["name"] === "string" ? model["name"] : table
    facts.set(keptName(table), { name, columns: columnKinds(model), uniqueSets: uniqueSetsOf(model), erasure: erasure[keptName(table)] })
  }
  return facts
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ")

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name) => b.includes(name))

/** A named column that the model does not hold, as a message; nothing when it holds it. */
function missingColumn(facts: ModelFacts, key: string, column: string): string[] {
  if (facts.columns[column] !== undefined) return []
  return [`Model "${facts.name}": \`${key}\` names "${column}", which is not a column of this model. Columns: ${quoted(Object.keys(facts.columns))}.`]
}

const VERSION_KINDS = ["datetime", "integer", "smallInt", "bigInt"]

/** The column-level checks on a source: the key columns exist, the version and keep columns are the right kind. */
function checkColumns(facts: ModelFacts, source: SourceSpec): string[] {
  const { id, tenant, version } = source.columns
  const named: Array<[string, string | undefined]> = [
    ["source.columns.id", id],
    ["source.columns.tenant", tenant],
    ["source.columns.version", version],
    ["source.keep", source.keep],
    ...Object.keys(source.map).map((column): [string, string] => ["source.map", column]),
  ]
  const missing = named.flatMap(([key, column]) => (column === undefined ? [] : missingColumn(facts, key, column)))
  return [...missing, ...checkColumnKinds(facts, source)]
}

function checkColumnKinds(facts: ModelFacts, source: SourceSpec): string[] {
  const versionKind = source.columns.version === undefined ? undefined : facts.columns[source.columns.version]
  const keepKind = source.keep === undefined ? undefined : facts.columns[source.keep]
  const problems: string[] = []
  if (versionKind !== undefined && !VERSION_KINDS.includes(versionKind)) {
    problems.push(
      `Model "${facts.name}": \`source.columns.version\` names "${source.columns.version}", a ${versionKind} column. It must be a datetime or an integer column.`,
    )
  }
  if (keepKind !== undefined && keepKind !== "json") {
    problems.push(`Model "${facts.name}": \`source.keep\` names "${source.keep}", a ${keepKind} column. It must be a json column.`)
  }
  return problems
}

/** Decision 6: the author declares the unique index the upsert conflicts on, and push refuses without it. */
function checkUniqueIndex(facts: ModelFacts, source: SourceSpec): string[] {
  const { id, tenant } = source.columns
  const wanted = tenant === undefined ? [id] : [tenant, id]
  if (facts.uniqueSets.some((set) => sameSet(set, wanted))) return []
  return [
    `Model "${facts.name}": a synced model needs a unique index on ${quoted(wanted)}, which is what a row is saved against. ` +
      `Add \`{ name: "<table>_source_key", fields: [${quoted(wanted)}], unique: true }\` to the model's \`indexes\`.`,
  ]
}

/** Decision 9: a list call's field map covers exactly the columns the event's map does. */
function checkShape(facts: ModelFacts, source: SourceSpec, where: string, shape: ShapeSpec | undefined): string[] {
  if (shape?.map === undefined) return []
  const have = Object.keys(shape.map)
  const want = Object.keys(source.map)
  const absent = want.filter((column) => !have.includes(column))
  const extra = have.filter((column) => !want.includes(column))
  if (absent.length === 0 && extra.length === 0) return []
  const parts = [...(absent.length > 0 ? [`leaves out ${quoted(absent)}`] : []), ...(extra.length > 0 ? [`adds ${quoted(extra)}`] : [])]
  return [`Model "${facts.name}": \`source.${where}.shape.map\` ${parts.join(" and ")}. It must cover the same columns as \`source.map\`.`]
}

/** One listed child of a shape: it must be a child of the source, have a path, and map only columns the child maps. */
function checkShapeChild(facts: ModelFacts, source: SourceSpec, key: string, table: string, entry: ShapeChildSpec): string[] {
  const child = (source.children ?? []).find((candidate) => candidate.table === table)
  if (child === undefined) {
    const tables = (source.children ?? []).map((candidate) => candidate.table)
    return [`Model "${facts.name}": \`${key}\` lists "${table}", which is not one of \`source.children\`. Children: ${tables.length > 0 ? quoted(tables) : "none"}.`]
  }
  const where = `${key}["${table}"]`
  const path = typeof entry.path === "string" && entry.path.length > 0 ? [] : [`Model "${facts.name}": \`${where}\` needs a \`path\`, where the child's rows sit in the answer.`]
  const unknown = Object.keys(entry.map ?? {}).filter((column) => child.map[column] === undefined)
  const keys = unknown.length === 0 ? [] : [`Model "${facts.name}": \`${where}.map\` names ${quoted(unknown)}, which the child's \`map\` does not fill. Columns: ${quoted(Object.keys(child.map))}.`]
  return [...path, ...keys]
}

/** The `children` of a shape: each entry checked against the source's own children. */
function checkShapeChildren(facts: ModelFacts, source: SourceSpec, where: string, shape: ShapeSpec | undefined): string[] {
  return Object.entries(shape?.children ?? {}).flatMap(([table, entry]) => checkShapeChild(facts, source, `source.${where}.shape.children`, table, entry))
}

function checkShapes(facts: ModelFacts, source: SourceSpec): string[] {
  const shapes: Array<[string, ShapeSpec | undefined]> = [
    ["firstCopy", source.firstCopy?.shape],
    ["changes", source.changes?.shape],
    ["refetch", source.refetch?.shape],
  ]
  return [
    ...shapes.flatMap(([where, shape]) => checkShapeChildren(facts, source, where, shape)),
    ...checkShape(facts, source, "firstCopy", source.firstCopy?.shape),
    ...checkShape(facts, source, "changes", source.changes?.shape),
    ...checkShape(facts, source, "refetch", source.refetch?.shape),
  ]
}

/**
 * Decision 36: every synced model needs a refetch rule, because the weekly sweep confirms a deletion
 * with the service before it deletes (decision 32). Decision 7 adds a second reason for an integration
 * that reads an unsigned tenant: it refetches every row it saves. One error carries both reasons.
 */
function checkRefetch(facts: ModelFacts, source: SourceSpec, integrations: IntegrationMap): string[] {
  if (source.refetch !== undefined) return []
  const unsigned = integrations[source.integration]?.events?.tenant?.unsigned === true
  const because = unsigned
    ? `integration "${source.integration}" reads its tenant from a header the signature does not cover, so the row is fetched by id from the outside service before it is saved, and `
    : `integration "${source.integration}": `
  return [
    `Model "${facts.name}": ${because}this synced model needs a \`source.refetch\` rule. ` +
      `Add one that fetches a row by id: the weekly sweep needs it to confirm a deletion with the service before it deletes the row.`,
  ]
}

function checkIntegration(facts: ModelFacts, source: SourceSpec, integrations: IntegrationMap): string[] {
  if (integrations[source.integration] !== undefined) return []
  const defined = Object.keys(integrations)
  return [
    `Model "${facts.name}": \`source.integration\` names integration "${source.integration}", which no definition declares. ` +
      `Defined: ${defined.length > 0 ? quoted(defined) : "none"}.`,
  ]
}

/** The settings of an `erasure` entry that name a column, as [setting, column]. */
function erasureColumns(erasure: ErasureSpec): Array<[string, string]> {
  const named: Array<[string, string]> = []
  if (erasure.tenant !== undefined) named.push(["erasure.tenant", erasure.tenant])
  if (erasure.subject !== undefined) named.push(["erasure.subject", erasure.subject])
  if (erasure.subjectFallback !== undefined) named.push(["erasure.subjectFallback", erasure.subjectFallback])
  for (const column of erasure.personal) named.push(["erasure.personal", column])
  return named
}

/** Decision 8: every name in `erasure` is a column, and a subject erase clears the kept object too. */
function checkErasure(facts: ModelFacts, source: SourceSpec | undefined): string[] {
  const erasure = facts.erasure
  if (erasure === undefined) return []
  const unknown = erasureColumns(erasure).flatMap(([key, column]) => missingColumn(facts, key, column))
  const keep = source?.keep
  if (erasure.subject === undefined || keep === undefined || erasure.personal.includes(keep)) return unknown
  return [...unknown, `Model "${facts.name}": \`erasure.subject\` is set, so the keep column "${keep}" holds a copy of the personal data and must be listed in \`erasure.personal\`.`]
}

/** One warning per synced model with an `erasure` entry, naming the columns it does not list as personal. */
function warnUnlisted(facts: ModelFacts, source: SourceSpec): string[] {
  const personal = facts.erasure?.personal
  if (facts.erasure === undefined || personal === undefined) return []
  const exempt = [source.columns.id, source.columns.tenant, source.columns.version]
  const unlisted = Object.keys(facts.columns).filter((column) => !personal.includes(column) && !exempt.includes(column))
  if (unlisted.length === 0) return []
  return [`Model "${facts.name}": ${quoted(unlisted)} are not listed in \`erasure.personal\`, so an erase of a subject leaves them as they are.`]
}

/** A listing's `page` style, its required fields and no others, on `firstCopy` and `changes`. */
function checkListings(facts: ModelFacts, source: SourceSpec): string[] {
  return (["firstCopy", "changes"] as const).flatMap((key) => {
    const listing = source[key]
    if (listing === undefined) return []
    const problem = listingPageProblem(listing.page, `source.${key}.page`, facts.name, key === "firstCopy")
    return problem === undefined ? [] : [problem]
  })
}

/** The value names a connection's session lookup produces: its claims without their `app_metadata.` prefix. */
function sessionValueNames(integrations: IntegrationMap, name: string): string[] {
  const claims = integrations[name]?.connection?.session?.claims ?? {}
  return Object.keys(claims).map((claim) => claim.replace(/^app_metadata\./, ""))
}

/** One `fromSession` map: each column is one of `facts`, each value name one the session lookup produces. */
function checkFromSessionMap(facts: ModelFacts, key: string, fromSession: Record<string, string> | undefined, produced: string[]): string[] {
  const entries = Object.entries(fromSession ?? {})
  const columns = entries.flatMap(([column]) => missingColumn(facts, key, column))
  const offered = produced.length > 0 ? `It produces: ${quoted(produced)}.` : `The connection has no \`session\` lookup, so it produces none.`
  const values = entries
    .filter(([, value]) => !produced.includes(value))
    .map(([column, value]) => `Model "${facts.name}": \`${key}\` maps "${column}" to "${value}", which the integration's \`connection.session.claims\` does not produce. ${offered}`)
  return [...columns, ...values]
}

/** Decision 37: a source's and its children's `fromSession` name real columns and values the session lookup produces. */
function checkFromSession(facts: ModelFacts, source: SourceSpec, integrations: IntegrationMap, models: Map<string, ModelFacts>): string[] {
  if (integrations[source.integration] === undefined) return []
  const produced = sessionValueNames(integrations, source.integration)
  const own = checkFromSessionMap(facts, "source.columns.fromSession", source.columns.fromSession, produced)
  const children = (source.children ?? []).flatMap((child, index) => {
    const childFacts = models.get(keptName(child.table))
    if (childFacts === undefined) return []
    return checkFromSessionMap(childFacts, `source.children[${index}].columns.fromSession`, child.columns.fromSession, produced)
  })
  return [...own, ...children]
}

/**
 * Decision 38 (refining decision 15): an erasure or remove topic cannot be refetched, so when the
 * tenant comes from a header the signature does not cover, each rule must read the tenant from the
 * signed body with `tenant.body`. Without it the server would refuse every such topic at run time.
 */
function checkUnsignedErasure(integrations: IntegrationMap): string[] {
  return Object.entries(integrations).flatMap(([name, integration]) => {
    if (integration.events?.tenant?.unsigned !== true) return []
    return Object.entries(integration.erasure ?? {})
      .filter(([, rule]) => rule.tenant === undefined)
      .map(
        ([topic]) =>
          `Integration "${name}": the erasure rule for "${topic}" has no \`tenant.body\`, and the integration reads its tenant from a header the signature does not cover. ` +
          `Add \`tenant: { body: "<path>" }\` to the rule so the tenant is read from the signed body; without it the server refuses the topic.`,
      )
  })
}

/** Every check that needs the model's source. */
function checkOneSource(facts: ModelFacts, source: SourceSpec, integrations: IntegrationMap, models: Map<string, ModelFacts>): string[] {
  return [
    ...checkIntegration(facts, source, integrations),
    ...checkColumns(facts, source),
    ...checkUniqueIndex(facts, source),
    ...checkShapes(facts, source),
    ...checkListings(facts, source),
    ...checkRefetch(facts, source, integrations),
    ...checkFromSession(facts, source, integrations, models),
  ]
}

/**
 * Check every synced model against the integrations and the schema. `errors` fail the push;
 * `warnings` are for the person pushing. A source naming a table the schema does not have is an error.
 */
export function checkSources(sources: SourceMap, integrations: IntegrationMap, ast: unknown): SourceCheckResult {
  const models = factsByTable(ast)
  const result: SourceCheckResult = { errors: checkUnsignedErasure(integrations), warnings: [] }
  for (const [table, source] of Object.entries(sources)) {
    const facts = models.get(table)
    if (facts === undefined) {
      result.errors.push(`Table "${table}" has a source for model "${source.model}", which the schema does not hold.`)
      continue
    }
    result.errors.push(...checkOneSource(facts, source, integrations, models))
    result.warnings.push(...warnUnlisted(facts, source))
  }
  for (const [table, facts] of models) result.errors.push(...checkErasure(facts, sources[table]))
  return result
}

/** {@link checkSources}, thrown as one {@link SourceCheckError} when anything fails; returns the warnings otherwise. */
export function assertSourcesValid(sources: SourceMap, integrations: IntegrationMap, ast: unknown): string[] {
  const { errors, warnings } = checkSources(sources, integrations, ast)
  if (errors.length > 0) throw new SourceCheckError(errors)
  return warnings
}
