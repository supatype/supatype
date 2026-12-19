/**
 * PostgREST's select grammar, read into a tree the SQL renderer walks.
 *
 * The same grammar `@supatype/client`'s `select-types.ts` reads at the type level, so a select string
 * types the same and returns the same shape over either client: `*`, columns, `alias:column`,
 * `column::cast`, JSON paths (`data->a->>b`), and embedded relations (`rel(...)`, `alias:rel(...)`,
 * nested, with `!inner` and a hint naming the foreign key or its column).
 *
 * Spreads (`...rel(...)`) and aggregates (`count()`) are refused by name rather than misread.
 */
import { RenderError } from "./sql.js"

/** One step of a JSON path: `->` keeps JSON, `->>` reads text. */
export interface JsonStep {
  readonly arrow: "->" | "->>"
  readonly key: string
}

/** A column reference with its JSON path, as a select item or a filter names it. */
export interface ColumnPath {
  readonly name: string
  readonly path: readonly JsonStep[]
}

export type SelectField =
  | { readonly kind: "star" }
  | (ColumnPath & { readonly kind: "column"; readonly alias: string | undefined; readonly cast: string | undefined })
  | {
      readonly kind: "embed"
      readonly name: string
      readonly alias: string | undefined
      readonly hint: string | undefined
      readonly inner: boolean
      readonly fields: readonly SelectField[]
    }

/** The key an item has in the JSON a row becomes: its alias, else the last JSON key, else its name. */
export function outputName(field: Exclude<SelectField, { kind: "star" }>): string {
  if (field.alias !== undefined) return field.alias
  if (field.kind === "column") return field.path.at(-1)?.key ?? field.name
  return field.name
}

/**
 * Split `text` on the commas outside parentheses and double quotes: `a, b(c, d)` is two items.
 * Shared with the logic grammar, which nests the same way.
 */
export function splitTopLevel(text: string): string[] {
  const items: string[] = []
  let depth = 0
  let quoted = false
  let current = ""
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? ""
    if (quoted && ch === "\\") {
      current += ch + (text[++i] ?? "")
      continue
    }
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch === "(") depth++
    else if (!quoted && ch === ")") depth--
    if (!quoted && depth === 0 && ch === ",") {
      items.push(current.trim())
      current = ""
      continue
    }
    current += ch
  }
  if (depth !== 0 || quoted) throw new RenderError(`unbalanced parentheses or quotes in "${text}"`)
  if (current.trim() !== "") items.push(current.trim())
  return items
}

const CAST = /^[A-Za-z_][A-Za-z0-9_ ]*(\[\])?$/

/** `data->a->>b` as a column and its path. Shared with filters, which name columns the same way. */
export function parseColumnPath(text: string): ColumnPath {
  const parts = text.split(/(->>|->)/)
  const name = (parts[0] ?? "").trim()
  if (name === "") throw new RenderError(`a column is missing its name in "${text}"`)
  const path: JsonStep[] = []
  for (let i = 1; i < parts.length; i += 2) {
    const arrow = parts[i] === "->>" ? "->>" : "->"
    const key = (parts[i + 1] ?? "").trim()
    if (key === "") throw new RenderError(`a JSON path in "${text}" ends without a key`)
    path.push({ arrow, key })
  }
  return { name, path }
}

/** `alias:rest` split into the alias and the rest. A `::` is a cast, never an alias. */
function splitAlias(item: string): { alias: string | undefined; rest: string } {
  const match = /^([^:()]+):(?!:)(.*)$/s.exec(item)
  if (match === null) return { alias: undefined, rest: item }
  return { alias: (match[1] ?? "").trim(), rest: (match[2] ?? "").trim() }
}

function parseColumn(item: string, alias: string | undefined): SelectField {
  const [target, cast, extra] = item.split("::").map((part) => part.trim())
  if (extra !== undefined) throw new RenderError(`"${item}" casts twice`)
  if (cast !== undefined && !CAST.test(cast)) throw new RenderError(`"${cast}" is not a type name`)
  return { kind: "column", ...parseColumnPath(target ?? ""), alias, cast }
}

function parseEmbed(item: string, alias: string | undefined): SelectField {
  const open = item.indexOf("(")
  const head = item.slice(0, open).trim()
  const [name, ...modifiers] = head.split("!").map((part) => part.trim())
  if (name === undefined || name === "") throw new RenderError(`an embedded relation is missing its name in "${item}"`)
  const inner = modifiers.includes("inner")
  const hints = modifiers.filter((modifier) => modifier !== "inner" && modifier !== "left")
  if (hints.length > 1) throw new RenderError(`"${head}" names more than one hint`)
  const fields = parseSelect(item.slice(open + 1, -1))
  return { kind: "embed", name, alias, hint: hints[0], inner, fields }
}

function parseItem(item: string): SelectField {
  if (item === "*") return { kind: "star" }
  if (item.startsWith("...")) throw new RenderError(`spread embeds ("${item}") are not supported by the server client yet`)
  const { alias, rest } = splitAlias(item)
  if (rest.endsWith(")")) {
    if (/^(count|sum|avg|min|max)\s*\(/i.test(rest)) {
      throw new RenderError(`aggregates ("${item}") are not supported by the server client yet`)
    }
    return parseEmbed(rest, alias)
  }
  return parseColumn(rest, alias)
}

/** A select string as a tree. An empty string selects every column, as PostgREST reads it. */
export function parseSelect(text: string): SelectField[] {
  const items = splitTopLevel(text)
  return items.length === 0 ? [{ kind: "star" }] : items.map(parseItem)
}
