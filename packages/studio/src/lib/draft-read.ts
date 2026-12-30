/**
 * What Studio will read for the preview's page. The page is the app's own code, written by an agent, so
 * its read is taken apart here and only what is understood is put back together: one table's own columns,
 * with no embedded resource, function or aggregate.
 */

const NAME = "[A-Za-z_][A-Za-z0-9_]*"
const PATH = `${NAME}(->>?[A-Za-z0-9_]+)*`
const SELECT_ITEM = new RegExp(`^(\\*|(${NAME}:)?${PATH}(::[A-Za-z0-9_]+)?)$`)
const ORDER_ITEM = new RegExp(`^${PATH}(\\.(asc|desc))?(\\.(nullsfirst|nullslast))?$`)
const COLUMN = new RegExp(`^${PATH}$`)
const OPERATORS = "eq|gt|gte|lt|lte|neq|like|ilike|match|imatch|in|is|isdistinct|fts|plfts|phfts|wfts|cs|cd|ov|sl|sr|nxr|nxl|adj"
const FILTER = new RegExp(`^(not\\.)?(${OPERATORS})(\\([A-Za-z0-9_]+\\))?\\.`)
const MAX_QUERY = 8000
const MAX_PARAMS = 50

type Check = (value: string) => boolean

const each = (item: RegExp): Check => (value) => value.split(",").every((part) => item.test(part.trim()))
const digits: Check = (value) => /^\d{1,9}$/.test(value)
/** A logic tree names the table's own columns: PostgREST reaches another table only through `select`. */
const tree: Check = (value) => value.startsWith("(") && value.endsWith(")")

const PARAMETERS = new Map<string, Check>([
  ["select", each(SELECT_ITEM)],
  ["order", each(ORDER_ITEM)],
  ["limit", digits],
  ["offset", digits],
  ["or", tree],
  ["and", tree],
  ["not.or", tree],
  ["not.and", tree],
])

function understood(name: string, value: string): boolean {
  const check = PARAMETERS.get(name)
  return check === undefined ? COLUMN.test(name) && FILTER.test(value) : check(value)
}

/** The query as it will be sent, rebuilt from its parts, or null when any part is not understood. */
export function draftQuery(query: string): string | null {
  if (query.length > MAX_QUERY) return null
  const parameters = [...new URLSearchParams(query)]
  if (parameters.length > MAX_PARAMS || !parameters.every(([name, value]) => understood(name, value))) return null
  return new URLSearchParams(parameters).toString()
}

const HEADERS = new Map<string, RegExp>([
  ["accept", /^(\*\/\*|application\/json|application\/vnd\.pgrst\.(object|array)\+json(;nulls=stripped)?)$/],
  ["range", /^\d{1,9}-\d{0,9}$/],
  ["range-unit", /^items$/],
  ["prefer", /^count=(exact|planned|estimated)$/],
])

/** The page's headers that shape the answer, or null when one asks for something else. */
export function draftHeaders(headers: Readonly<Record<string, string>>): Record<string, string> | null {
  const entries = Object.entries(headers).map(([name, value]): [string, string] => [name.toLowerCase(), value])
  const known = entries.every(([name, value]) => HEADERS.get(name)?.test(value) === true)
  return known ? Object.fromEntries(entries) : null
}
