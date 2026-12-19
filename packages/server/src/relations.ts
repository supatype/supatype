/**
 * The foreign keys and keys of a schema, read from the catalog, and the embeds they make possible.
 *
 * PostgREST keeps the same facts in its schema cache. The rules here follow `select-types.ts` in
 * `@supatype/client`, which types an embed: a key on this table is to-one; a key on the other table
 * is to-many unless its columns are unique; failing both, a table holding keys to both sides is the
 * junction of a many-to-many. A hint picks one key when there are several, by the constraint's name
 * or a column of it, or by the junction table's name.
 */
import { isJsonObject } from "@supatype/client/internal"
import { RenderError } from "./sql.js"

/** One foreign key: `columns` of `table` reference `refColumns` of `refTable`. */
export interface ForeignKey {
  readonly name: string
  readonly table: string
  readonly columns: readonly string[]
  readonly refTable: string
  readonly refColumns: readonly string[]
}

export interface SchemaFacts {
  readonly foreignKeys: readonly ForeignKey[]
  /** Each table's primary key columns. */
  readonly primaryKeys: ReadonlyMap<string, readonly string[]>
  /** Each table's primary key and unique constraints, as sorted, comma-joined column lists. */
  readonly uniqueKeys: ReadonlyMap<string, ReadonlySet<string>>
}

/** How a parent row reaches the rows of an embed. */
export type Embed =
  | { readonly kind: "one" | "many"; readonly table: string; readonly fk: ForeignKey; readonly forward: boolean }
  | { readonly kind: "junction"; readonly table: string; readonly junction: string; readonly toParent: ForeignKey; readonly toTarget: ForeignKey }

/** Reads the facts the catalog holds about `schema`. One round trip. */
export const SCHEMA_FACTS_SQL = `
select json_build_object(
  'foreignKeys', coalesce((
    select json_agg(json_build_object(
      'name', c.conname, 'table', src.relname, 'refTable', tgt.relname,
      'columns', (select json_agg(a.attname order by k.i) from unnest(c.conkey) with ordinality k(n, i)
                  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n),
      'refColumns', (select json_agg(a.attname order by k.i) from unnest(c.confkey) with ordinality k(n, i)
                     join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n)))
    from pg_constraint c
    join pg_class src on src.oid = c.conrelid
    join pg_class tgt on tgt.oid = c.confrelid
    where c.contype = 'f' and src.relnamespace = $1::regnamespace and tgt.relnamespace = $1::regnamespace), '[]'),
  'keys', coalesce((
    select json_agg(json_build_object(
      'table', t.relname, 'primary', c.contype = 'p',
      'columns', (select json_agg(a.attname order by k.i) from unnest(c.conkey) with ordinality k(n, i)
                  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n)))
    from pg_constraint c join pg_class t on t.oid = c.conrelid
    where c.contype in ('p', 'u') and t.relnamespace = $1::regnamespace), '[]')
)::text as facts`

interface KeyRow {
  readonly table: string
  readonly primary: boolean
  readonly columns: readonly string[]
}

function keyOf(columns: readonly string[]): string {
  return [...columns].sort().join(",")
}

function isNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isForeignKey(value: unknown): value is ForeignKey {
  if (!isJsonObject(value)) return false
  const { name, table, refTable, columns, refColumns } = value
  return typeof name === "string" && typeof table === "string" && typeof refTable === "string" && isNames(columns) && isNames(refColumns)
}

function isKeyRow(value: unknown): value is KeyRow {
  return isJsonObject(value) && typeof value["table"] === "string" && typeof value["primary"] === "boolean" && isNames(value["columns"])
}

/** The facts query's answer as a {@link SchemaFacts}. */
export function readSchemaFacts(text: string): SchemaFacts {
  const parsed: unknown = JSON.parse(text)
  const foreignKeys = isJsonObject(parsed) && Array.isArray(parsed["foreignKeys"]) ? parsed["foreignKeys"].filter(isForeignKey) : []
  const keys = isJsonObject(parsed) && Array.isArray(parsed["keys"]) ? parsed["keys"].filter(isKeyRow) : []
  const primaryKeys = new Map<string, readonly string[]>()
  const uniqueKeys = new Map<string, Set<string>>()
  for (const key of keys) {
    if (key.primary) primaryKeys.set(key.table, key.columns)
    const known = uniqueKeys.get(key.table) ?? new Set<string>()
    known.add(keyOf(key.columns))
    uniqueKeys.set(key.table, known)
  }
  return { foreignKeys, primaryKeys, uniqueKeys }
}

function hinted(fk: ForeignKey, hint: string | undefined): boolean {
  return hint === undefined || fk.name === hint || fk.columns.includes(hint)
}

function isUnique(facts: SchemaFacts, fk: ForeignKey): boolean {
  return facts.uniqueKeys.get(fk.table)?.has(keyOf(fk.columns)) === true
}

function single<T>(found: readonly T[], from: string, name: string): T | undefined {
  if (found.length > 1) {
    throw new RenderError(
      `more than one relationship was found for '${from}' and '${name}': add a hint naming the foreign key or its column`,
      "PGRST201",
      300,
    )
  }
  return found[0]
}

/** Keys on `from` that reach `name`: by the referenced table's name, the key's name, or its one column. */
function forwardEmbed(facts: SchemaFacts, from: string, name: string, hint: string | undefined): Embed | undefined {
  const found = facts.foreignKeys.filter(
    (fk) =>
      fk.table === from &&
      (fk.refTable === name || fk.name === name || (fk.columns.length === 1 && fk.columns[0] === name)) &&
      hinted(fk, hint),
  )
  const fk = single(found, from, name)
  return fk === undefined ? undefined : { kind: "one", table: fk.refTable, fk, forward: true }
}

/** Keys on `name` that reach `from`: to-many, or to-one when the key's columns are unique. */
function backwardEmbed(facts: SchemaFacts, from: string, name: string, hint: string | undefined): Embed | undefined {
  const found = facts.foreignKeys.filter((fk) => fk.refTable === from && (fk.table === name || fk.name === name) && hinted(fk, hint))
  const fk = single(found, from, name)
  if (fk === undefined) return undefined
  return { kind: isUnique(facts, fk) ? "one" : "many", table: fk.table, fk, forward: false }
}

/** A table holding keys to both `from` and `name`. */
function junctionEmbed(facts: SchemaFacts, from: string, name: string, hint: string | undefined): Embed | undefined {
  const found: Embed[] = []
  for (const toParent of facts.foreignKeys.filter((fk) => fk.refTable === from)) {
    if (hint !== undefined && toParent.table !== hint) continue
    for (const toTarget of facts.foreignKeys) {
      if (toTarget.table !== toParent.table || toTarget.refTable !== name || toTarget === toParent) continue
      found.push({ kind: "junction", table: name, junction: toParent.table, toParent, toTarget })
    }
  }
  return single(found, from, name)
}

/** How `from` embeds `name`, or a PostgREST-worded refusal when nothing links them. */
export function resolveEmbed(facts: SchemaFacts, from: string, name: string, hint: string | undefined): Embed {
  const embed = forwardEmbed(facts, from, name, hint) ?? backwardEmbed(facts, from, name, hint) ?? junctionEmbed(facts, from, name, hint)
  if (embed !== undefined) return embed
  throw new RenderError(`Could not find a relationship between '${from}' and '${name}' in the schema cache`, "PGRST200", 400)
}
