/**
 * Utilities for `pull` and `introspect`, map engine DatabaseState to Model<> scaffold.
 */

import { toSnakeCase } from "@supatype/schema-extract/augmentation-relationships"

export interface DbColumnState {
  name: string
  dataType: string
  udtName: string
  nullable: boolean
  default?: string | null
  ordinalPosition?: number
  /** `GENERATED ... AS IDENTITY`. Absent when false. */
  isIdentity?: boolean
  /** `ALWAYS` or `BY DEFAULT` for an identity column. */
  identityGeneration?: string | null
  /** `GENERATED ALWAYS AS (...) STORED`. Absent when false. */
  isGenerated?: boolean
  /** A generated column's expression, as Postgres deparses it. */
  generationExpression?: string | null
}

export interface DbTableState {
  schema?: string
  name: string
  columns: DbColumnState[]
}

export interface DbConstraintState {
  table: string
  name: string
  constraintType: string
  columns: string[]
  /** The referenced table's schema. Absent from engines older than 0.7.0, which did not report it. */
  foreignSchema?: string | null
  foreignTable?: string | null
  foreignColumns?: string[] | null
  /** A foreign key's delete rule, as Postgres names it: `NO ACTION`, `RESTRICT`, `CASCADE`, ... */
  onDelete?: string | null
  comment?: string | null
}

export interface DbIndexState {
  table: string
  name: string
  columns: string[]
  unique: boolean
  method: string
  isPrimary: boolean
  comment?: string | null
}

/** A row level security policy on a table, as the engine's introspection reports it. */
export interface DbRlsPolicyState {
  table: string
  name: string
  /** Postgres's letter for the command (`r`, `a`, `w`, `d` or `*`), from `pg_policy.polcmd`. */
  command: string
}

export interface DatabaseStateJson {
  schema?: string
  tables: DbTableState[]
  constraints?: DbConstraintState[]
  indexes?: DbIndexState[]
  rlsPolicies?: DbRlsPolicyState[]
}

export interface ColumnInfo {
  name: string
  pgType: string
  nullable: boolean
  isPrimary: boolean
  isUnique: boolean
  hasDefault: boolean
  /** The column's single-column foreign key, when the engine reported the referenced schema. */
  references?: { schema: string; table: string; column: string; onDelete: string | null }
  /** `ALWAYS` or `BY DEFAULT` when the column is an identity column. */
  identity?: string
  /** The expression when the column is a stored generated one. */
  generated?: string
  /** A serial: numbered by its default, `nextval` of a sequence (declared `AutoIncrement`). */
  serial?: boolean
  /** Set when the column is an identity or generated one the engine cannot declare as such. */
  undeclarable?: string
  /** Set when the table has no `title` column, so a slug cannot be drafted as made from one. */
  noSlugSource?: boolean
}

/**
 * Map engine introspection column to {@link ColumnInfo}. How the database fills it (an identity,
 * generated or serial column) is declared only when `identityColumns`, the engine reading them.
 */
export function introspectColumnToColumnInfo(
  col: DbColumnState,
  opts: { identityColumns?: boolean; primaryKey?: readonly string[] } = {},
): ColumnInfo {
  const filled = col.isIdentity === true ? "an identity" : col.isGenerated === true ? "a generated" : undefined
  const declares = opts.identityColumns === true
  return {
    name: col.name,
    pgType: col.udtName || col.dataType,
    nullable: col.nullable,
    isPrimary: isKeyColumn(col, opts.primaryKey),
    isUnique: false,
    hasDefault: col.default != null && col.default !== "",
    ...(declares && col.isIdentity === true && { identity: col.identityGeneration ?? "ALWAYS" }),
    ...(declares &&
      col.isGenerated === true &&
      col.generationExpression != null && { generated: col.generationExpression }),
    ...(declares && !col.nullable && col.default?.startsWith("nextval(") === true && { serial: true }),
    ...(!declares &&
      filled !== undefined && {
        undeclarable: `${filled} column; this engine does not support identity and generated columns: update it, or declare it by hand`,
      }),
  }
}

/**
 * Whether `col` is part of its table's primary key. `primaryKey` is the table's real key constraint
 * as introspection reports it; without one (an engine that reported none) a uuid column named `id`
 * is taken as the key, as it always was.
 */
function isKeyColumn(col: DbColumnState, primaryKey: readonly string[] | undefined): boolean {
  if (primaryKey !== undefined && primaryKey.length > 0) return primaryKey.includes(col.name)
  return isImplicitUuidId(col.name, col.udtName || col.dataType)
}

/**
 * The one uuid column named `id`: the key the extractor takes for a model without declaring it,
 * and the column pull drafts as `id: UUID`.
 */
function isImplicitUuidId(name: string, pgType: string): boolean {
  return name === "id" && pgType.toLowerCase().includes("uuid")
}

/**
 * The columns of `table`'s primary key; empty when none was reported. The engine reports a key as
 * the index backing it (`isPrimary`), and a key constraint is read the same way when one is sent.
 */
function primaryKeyColumns(
  table: string,
  constraints: DbConstraintState[] | undefined,
  indexes: DbIndexState[] | undefined,
): string[] {
  const index = (indexes ?? []).find((i) => i.table === table && i.isPrimary)
  const constraint = (constraints ?? []).find((c) => c.table === table && c.constraintType === "primaryKey")
  return index?.columns ?? constraint?.columns ?? []
}

/**
 * Whether the extractor already takes this column as its model's key without a wrapper: the one
 * uuid column named `id`, alone. Any other key (another name, another type, a composite) has to be
 * declared, in the wrapper {@link keyWrapper} picks.
 */
function keyNeedsWrapper(col: ColumnInfo, key: readonly string[]): boolean {
  return col.isPrimary && !(key.length <= 1 && isImplicitUuidId(col.name, col.pgType))
}

/**
 * The wrapper a key column is declared with: `PrimaryKey<>` when the database fills it (a default,
 * a sequence, an identity or a generated column), `NaturalKey<>` when the caller types it. Push
 * refuses a typed key on a model the database does not have yet unless it says `NaturalKey<>`, so a
 * pulled schema pushed to a fresh database needs the marker. The key can never change either way.
 */
function keyWrapper(col: DbColumnState, info: ColumnInfo): "PrimaryKey" | "NaturalKey" {
  return info.hasDefault || col.isIdentity === true || col.isGenerated === true ? "PrimaryKey" : "NaturalKey"
}

/**
 * A field line with its type wrapped in `wrapper<>`. Only the first line is the field: a note or
 * relation TODO may follow it, and a trailing `// ...` stays outside the wrapper.
 */
function wrapKey(field: string, wrapper: string): string {
  const [first = "", ...rest] = field.split("\n")
  const match = /^(\w+): (.*?)( \/\/ .*)?$/.exec(first)
  if (match === null) return field
  const [, name, type, note = ""] = match
  return [`${name}: ${wrapper}<${type}>${note}`, ...rest].join("\n")
}

function singleColumnUniques(
  table: string,
  constraints: DbConstraintState[] | undefined,
): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const c of constraints ?? []) {
    if (c.table !== table || c.constraintType !== "unique" || c.columns.length !== 1) continue
    out.set(c.columns[0]!, true)
  }
  return out
}

function compositeIndexes(
  table: string,
  indexes: DbIndexState[] | undefined,
): Array<{ fields: string[]; unique: boolean }> {
  const out: Array<{ fields: string[]; unique: boolean }> = []
  for (const idx of indexes ?? []) {
    if (idx.table !== table || idx.isPrimary || idx.columns.length < 2) continue
    out.push({ fields: idx.columns, unique: idx.unique })
  }
  return out
}

/** Map a Postgres column to a Model<> field type string (draft). */
export function pgTypeToModelField(col: ColumnInfo): string {
  const type = col.pgType.toLowerCase()
  return databaseFilledField(col, type) ?? namedField(col, type) ?? typedField(col, type) ?? scalarField(col, type)
}

/** `Optional<` and `>` round a nullable column's type, nothing round another. */
function optionalWrap(col: ColumnInfo): { optional: string; optionalClose: string } {
  return { optional: col.nullable ? "Optional<" : "", optionalClose: col.nullable ? ">" : "" }
}

/**
 * How the database fills it, declared as such (identity-contract): an identity column numbered by
 * the database, a serial, a generated one computed from the row; or one the engine cannot declare.
 */
function databaseFilledField(col: ColumnInfo, type: string): string | undefined {
  const name = col.name
  const identity = identityField(col, type)
  if (identity !== undefined) return identity
  if (col.serial === true && /int[48]|integer|bigint/.test(type)) {
    return `${name}: AutoIncrement<${type.includes("int8") || type.includes("bigint") ? "bigint" : "number"}>`
  }
  if (col.undeclarable !== undefined) {
    const { undeclarable, ...plain } = col
    const declared = pgTypeToModelField(plain)
    return `${declared} // TODO: ${undeclarable}`
  }
  if (col.generated !== undefined) {
    const { generated, ...plain } = col
    const declared = pgTypeToModelField({ ...plain, nullable: false, isUnique: false }).split("\n")[0] ?? ""
    const inner = declared.slice(declared.indexOf(":") + 1).trim()
    const field = `Generated<${inner}, ${JSON.stringify(generated)}>`
    return `${name}: ${col.nullable ? `Optional<${field}>` : field}`
  }
  return undefined
}

/** An identity column, at its width. */
function identityField(col: ColumnInfo, type: string): string | undefined {
  const name = col.name
  if (col.identity !== undefined && /int[248]|smallint|integer|bigint/.test(type)) {
    const byDefault = col.identity === "BY DEFAULT"
    if (type.includes("int2") || type.includes("smallint")) {
      return `${name}: SmallInt<{ identity: "${byDefault ? "by-default" : "always"}" }>`
    }
    const width = type.includes("int8") || type.includes("bigint") ? "bigint" : "number"
    return `${name}: Identity<${width}${byDefault ? ', "by-default"' : ""}>`
  }
  return undefined
}

/** A column its name decides: a user's id, the key, a relation, the timestamps. */
function namedField(col: ColumnInfo, type: string): string | undefined {
  const name = col.name
  // A uuid is a user's id when its foreign key names auth.users(id) (#19). Only then: drafting every
  // uuid `id` as one declared each table's key to be a user's id.
  if (type.includes("uuid") && referencesAuthUser(col)) {
    return authUserIdField(col)
  }
  if (isImplicitUuidId(name, type)) {
    return `id: UUID`
  }
  if (name.endsWith("_id") && type.includes("uuid")) {
    const base = name.replace(/_id$/, "")
    const rel = base.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    const relName = rel.charAt(0).toUpperCase() + rel.slice(1)
    return `${name}: UUID\n  // TODO: relation, RelatedTo<"${relName}">`
  }
  if (name === "created_at" || name === "updated_at") {
    return `${name}: Timestamp`
  }
  if (name === "deleted_at") {
    return `${name}: Optional<Timestamp>`
  }
  return undefined
}

/** A timestamp, uuid, email or slug, with its nullability and uniqueness. */
function typedField(col: ColumnInfo, type: string): string | undefined {
  const name = col.name
  const { optional, optionalClose } = optionalWrap(col)
  if (type.includes("timestamptz") || type.includes("timestamp with time zone")) {
    return `${name}: ${optional}Timestamp${optionalClose}`
  }
  if (type.includes("uuid")) {
    const inner = col.isUnique ? "Unique<UUID>" : "UUID"
    return `${name}: ${optional}${inner}${optionalClose}`
  }
  if (name.includes("email") && (type.includes("text") || type.includes("varchar"))) {
    const inner = col.isUnique ? "Unique<Email>" : "Email"
    return `${name}: ${optional}${inner}${optionalClose}`
  }
  if ((name === "slug" || name.endsWith("_slug")) && col.noSlugSource !== true) {
    return `${name}: Slug<"title">`
  }
  return undefined
}

/** A JSON, boolean, integer or text column; any other type is drafted as a string with a TODO. */
function scalarField(col: ColumnInfo, type: string): string {
  const name = col.name
  const { optional, optionalClose } = optionalWrap(col)
  if (type.includes("jsonb")) {
    return `${name}: ${optional}JSON${optionalClose}`
  }
  if (type.includes("bool")) {
    return `${name}: ${optional}boolean${optionalClose}`
  }
  if (type.includes("int8") || type.includes("bigint")) {
    return `${name}: ${optional}BigInt${optionalClose}`
  }
  if (type.includes("int")) {
    return `${name}: ${optional}Int${optionalClose}`
  }
  if (type.includes("text") || type.includes("varchar")) {
    const inner = col.isUnique ? "Unique<string>" : "string"
    return `${name}: ${optional}${inner}${optionalClose}`
  }

  return `${name}: string /* TODO: ${col.pgType} */`
}

function referencesAuthUser(col: ColumnInfo): boolean {
  const ref = col.references
  return ref !== undefined && ref.schema === "auth" && ref.table === "users" && ref.column === "id"
}

/** The `AuthUserOnDelete` of each Postgres delete rule SupatypeAuthUserId can declare. */
const AUTH_USER_ON_DELETE: Readonly<Record<string, string>> = {
  CASCADE: "cascade",
  RESTRICT: "restrict",
  "SET NULL": "setNull",
}

/**
 * The SupatypeAuthUserId field for a column keyed to auth.users(id). Its `onDelete` is what declares
 * the foreign key: left out, the field has none. A rule the type cannot declare (`NO ACTION`,
 * `SET DEFAULT`) is drafted without it and says so, because a push would then drop the key.
 */
function authUserIdField(col: ColumnInfo): string {
  const rule = col.references?.onDelete ?? "NO ACTION"
  const onDelete = AUTH_USER_ON_DELETE[rule]
  const type = onDelete === undefined ? "SupatypeAuthUserId" : `SupatypeAuthUserId<{ onDelete: "${onDelete}" }>`
  const field = `${col.name}: ${col.nullable ? `Optional<${type}>` : type}`
  if (onDelete !== undefined) return field
  return (
    `${field} // TODO: the database key is ON DELETE ${rule}, which SupatypeAuthUserId cannot declare. ` +
    'Without onDelete it declares no foreign key, so a push drops it: choose "restrict", "cascade" or "setNull".'
  )
}

/**
 * Each column of `table` with a single-column foreign key, keyed by column. Only keys whose schema
 * the engine reported: an engine older than 0.7.0 names the table alone, and a `users` table in
 * `auth` cannot be told from any other.
 */
function singleColumnForeignKeys(
  table: string,
  constraints: DbConstraintState[] | undefined,
): Map<string, NonNullable<ColumnInfo["references"]>> {
  const out = new Map<string, NonNullable<ColumnInfo["references"]>>()
  for (const c of constraints ?? []) {
    if (c.table !== table || c.constraintType !== "foreignKey" || c.columns.length !== 1) continue
    if (typeof c.foreignSchema !== "string" || typeof c.foreignTable !== "string" || c.foreignColumns?.length !== 1) continue
    out.set(c.columns[0]!, { schema: c.foreignSchema, table: c.foreignTable, column: c.foreignColumns[0]!, onDelete: c.onDelete ?? null })
  }
  return out
}

/** Convert snake_case table name to PascalCase model export name. */
export function toModelName(s: string): string {
  return s
    .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    .replace(/^([a-z])/, (c: string) => c.toUpperCase())
}

/** The columns drafted after every other one, as timestamps. */
const TIMESTAMP_COLUMNS: readonly string[] = ["created_at", "updated_at"]

/** A field line for each timestamp column the table has, keeping its nullability. */
function timestampLines(columns: readonly DbColumnState[]): string[] {
  return TIMESTAMP_COLUMNS.flatMap((name) => {
    const column = columns.find((c) => c.name === name)
    if (column === undefined) return []
    return [`  ${name}: ${column.nullable ? "Optional<Timestamp>" : "Timestamp"}`]
  })
}

/** Generate draft schema/index.ts content from introspected DatabaseState. */
export function databaseStateToSchemaScaffold(
  state: DatabaseStateJson,
  opts: { identityColumns?: boolean } = {},
): string {
  const constraints = state.constraints ?? []
  const indexes = state.indexes ?? []
  const skipTables = new Set(["spatial_ref_sys", "schema_migrations"])

  const lines: string[] = [
    "// DRAFT: generated by `supatype pull`. Review access rules, relations, and indexes before push.",
    'import type { Model, Private, UUID, Timestamp, Optional, Unique, Email, Slug, SupatypeAuthUserId, JSON, Int, BigInt, SmallInt, Identity, Generated, AutoIncrement, PrimaryKey, NaturalKey } from "@supatype/types"',
    "",
  ]

  for (const table of state.tables) {
    if (skipTables.has(table.name) || table.name.startsWith("_")) continue

    const modelName = toModelName(table.name)
    const uniques = singleColumnUniques(table.name, constraints)
    const foreignKeys = singleColumnForeignKeys(table.name, constraints)
    const modelIndexes = compositeIndexes(table.name, indexes)
    const key = primaryKeyColumns(table.name, constraints, indexes)

    const fieldLines: string[] = []
    const noSlugSource = !table.columns.some((c) => c.name === "title")
    for (const col of table.columns) {
      if (TIMESTAMP_COLUMNS.includes(col.name)) continue
      const info = introspectColumnToColumnInfo(col, { ...opts, primaryKey: key })
      info.isUnique = uniques.get(col.name) ?? false
      info.noSlugSource = noSlugSource
      const references = foreignKeys.get(col.name)
      if (references !== undefined) info.references = references
      const declared = pgTypeToModelField(info)
      fieldLines.push(`  ${keyNeedsWrapper(info, key) ? wrapKey(declared, keyWrapper(col, info)) : declared}`)
    }

    fieldLines.push(...timestampLines(table.columns))

    const indexBlock =
      modelIndexes.length > 0
        ? `  indexes: [\n${modelIndexes
            .map(
              (idx) =>
                `    { fields: [${idx.fields.map((f) => JSON.stringify(f)).join(", ")}]${idx.unique ? ", unique: true" : ""} },`,
            )
            .join("\n")}\n  ],`
        : ""

    lines.push(`export type ${modelName} = Model<{`)
    lines.push(fieldLines.join("\n"))
    lines.push(`}, {`)
    // The table a model maps to is its name in snake_case unless it says otherwise, so a table that
    // name does not come back to (`HTTPLog`, `Orders`) is named, or a push would create a new one.
    if (toSnakeCase(modelName) !== table.name) lines.push(`  tableName: ${JSON.stringify(table.name)},`)
    lines.push(...closedAccessLines(table.name, state.rlsPolicies ?? []))
    if (indexBlock !== "") lines.push(indexBlock)
    lines.push(`}>`)
    lines.push("")
  }

  return lines.join("\n")
}

/** Postgres's letters for a policy's command (`pg_policy.polcmd`), as SQL names them. */
const POLICY_COMMANDS: Readonly<Record<string, string>> = { r: "SELECT", a: "INSERT", w: "UPDATE", d: "DELETE", "*": "ALL" }

/**
 * A policy's command as SQL names it. The engine reports Postgres's letter, and a command already
 * spelled out is kept; anything else is quoted as a string, so it cannot end the comment it is in.
 */
function policyCommand(command: string): string {
  const named = POLICY_COMMANDS[command] ?? command
  return Object.values(POLICY_COMMANDS).includes(named) ? named : commentSafe(command)
}

/** U+2028 and U+2029, each with what a JSON string writes for it ({@link commentSafe}). */
const COMMENT_ENDING_SEPARATORS: readonly (readonly [string, string])[] = [0x2028, 0x2029].map(
  (code) => [String.fromCharCode(code), `${String.fromCharCode(92)}u${code.toString(16)}`] as const,
)

/**
 * `text` quoted as a JSON string that cannot end the `//` comment it is written into. JSON escapes a
 * newline but leaves U+2028 and U+2029 as they are, and TypeScript ends a line comment at either.
 */
function commentSafe(text: string): string {
  let quoted = JSON.stringify(text)
  for (const [separator, escaped] of COMMENT_ENDING_SEPARATORS) quoted = quoted.replaceAll(separator, escaped)
  return quoted
}

/**
 * A pulled table's draft access block, closing brace included: closed, with a TODO naming each RLS
 * policy found on the table. Every rule used to be drafted `Public` whatever the policies said, so a
 * draft pushed unchanged opened the table to everyone (decision D5, local test round 3). Each name
 * is quoted ({@link commentSafe}): whoever wrote a policy named it, and a line break in a name ended
 * the one-line comment and left the rest of the name in the scaffold as code.
 */
function closedAccessLines(table: string, policies: readonly DbRlsPolicyState[]): string[] {
  const found = policies.filter((policy) => policy.table === table)
  const named = found.map((policy) => `${commentSafe(policy.name)} (${policyCommand(policy.command)})`).join(", ")
  const todo =
    found.length === 0
      ? `No RLS policy was found on ${commentSafe(table)}.`
      : `RLS policies on ${commentSafe(table)}: ${named}.`
  return [
    `  // TODO: closed until you write its rules. ${todo}`,
    `  access: {`,
    ...["read", "create", "update", "delete"].map((op) => `    ${op}: Private`),
    `  },`,
  ]
}

/** Human-readable introspection summary for `supatype introspect`. */
export function printIntrospectSummary(state: DatabaseStateJson): void {
  console.log(`Schema: ${state.schema ?? "public"}`)
  console.log(`Tables: ${state.tables.length}`)
  for (const table of state.tables) {
    console.log(`\n  ${table.name} (${table.columns.length} columns)`)
    for (const col of table.columns) {
      const nullMark = col.nullable ? "?" : ""
      console.log(`    ${col.name}${nullMark}: ${col.udtName || col.dataType}`)
    }
  }
  const constraintCount = state.constraints?.length ?? 0
  const indexCount = state.indexes?.length ?? 0
  if (constraintCount + indexCount > 0) {
    console.log(`\nConstraints: ${constraintCount}, Indexes: ${indexCount}`)
  }
}

/** @deprecated Legacy pull helper, use {@link pgTypeToModelField}. */
export function pgTypeToField(col: ColumnInfo): string {
  const opts: Record<string, unknown> = { required: !col.nullable }
  if (col.isPrimary) opts["primaryKey"] = true
  if (col.isUnique && !col.isPrimary) opts["unique"] = true
  const optsStr = JSON.stringify(opts)

  const type = col.pgType.toLowerCase()

  if (type.includes("uuid")) return `field.uuid(${optsStr})`
  if (type.includes("text") || type.includes("varchar") || type.includes("char"))
    return `field.text(${optsStr})`
  if (type.includes("int8") || type.includes("bigint")) return `field.bigInt(${optsStr})`
  if (type.includes("int2") || type.includes("smallint")) return `field.smallInt(${optsStr})`
  if (type.includes("interval")) return `field.interval(${optsStr})`
  if (type.includes("int") || type.includes("serial")) return `field.integer(${optsStr})`
  if (type.includes("float") || type.includes("double") || type.includes("real"))
    return `field.float(${optsStr})`
  if (type.includes("numeric") || type.includes("decimal")) return `field.decimal(${optsStr})`
  if (type.includes("bool")) return `field.boolean(${optsStr})`
  if (type.includes("timestamptz") || type.includes("timestamp with time zone"))
    return `field.datetime(${optsStr})`
  if (type.includes("timestamp")) return `field.timestamp(${optsStr})`
  if (type.includes("date")) return `field.date(${optsStr})`
  if (type.includes("jsonb")) return `field.json({ ...${optsStr}, jsonb: true })`
  if (type.includes("json")) return `field.json(${optsStr})`
  if (type.includes("inet")) return `field.ip(${optsStr})`
  if (type.includes("cidr")) return `field.cidr(${optsStr})`
  if (type.includes("macaddr")) return `field.macaddr(${optsStr})`
  if (type.includes("bytea")) return `field.bytea(${optsStr})`
  if (type.includes("money")) return `field.money(${optsStr})`
  if (type.includes("xml")) return `field.xml(${optsStr})`
  if (type.includes("tsvector")) return `field.tsvector(${optsStr})`
  if (type.includes("tsquery")) return `field.tsquery(${optsStr})`

  return `field.text({ ...${optsStr} }) /* TODO: ${col.pgType} */`
}

/** @deprecated Use {@link toModelName}. */
export function toCamelCase(s: string): string {
  return toModelName(s)
}
