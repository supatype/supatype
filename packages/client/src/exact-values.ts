/**
 * Keeping exact-value columns intact across `JSON.parse`.
 *
 * `bigInt`, `decimal` and `money` name values no binary float holds. Postgres stores them exactly
 * and PostgREST writes the correct digits on the wire, as unquoted JSON numbers. `JSON.parse` then
 * reads each one into an IEEE-754 double, and 9007199254740993 comes back as 9007199254740992.
 *
 * Nothing after the parse can recover the digits, so the repair has to happen on the response text
 * while they are still there: quote the value, let `JSON.parse` produce a string, and convert from
 * that. This also makes runtime agree with the generated types, which declare `bigint` for BIGINT
 * and `string` for the two NUMERIC kinds, matching `@supatype/types`.
 *
 * Deliberately not implemented with `JSON.parse`'s source-accessing reviver: that is recent enough
 * that a runtime without it would silently fall back to corruption, which is the failure this
 * module exists to remove.
 */

import { isJsonObject, isOneOf } from "./json.js"

/**
 * The shapes a column can need. `numeric` covers both `decimal` and `money`. The `[]` forms are
 * Postgres arrays of the same, which protect and convert each element the way the single value is.
 */
export type ExactKind = "bigint" | "numeric" | "bigint[]" | "numeric[]"

/** Column name to kind, for the table being read. */
export type ExactFields = Readonly<Record<string, ExactKind>>

/** Whether this client knows the kind. A newer generator or service may name ones it does not. */
export const isExactKind = isOneOf(["bigint", "numeric", "bigint[]", "numeric[]"])

/**
 * The columns whose kind this client knows. A kind it does not know is ignored, not refused: that
 * column's value passes through as sent, so a future kind never costs a whole row or change.
 */
export function knownExactKinds(columns: Readonly<Record<string, string>>): ExactFields {
  const known: Record<string, ExactKind> = {}
  for (const [column, kind] of Object.entries(columns)) {
    if (isExactKind(kind)) known[column] = kind
  }
  return known
}

const WHITESPACE = new Set([" ", "\t", "\n", "\r"])
const QUOTE = '"'

/**
 * A numeric literal found as the value of a key, or as an element of an array that is, with where
 * it sits in the text. For an element, `key` and `depth` are those of the column holding the
 * array, however deeply the element is nested in it.
 */
type KeyedNumber = {
  readonly key: string
  readonly depth: number
  readonly element: boolean
  /** The keys of the objects and arrays holding the row, outermost first, as in `["children", "fields", "created"]`. */
  readonly path: readonly string[]
  readonly start: number
  readonly end: number
}

/** An open `{` or `[`, and the column an array belongs to when it is one's value. */
type Frame = {
  readonly container: "{" | "["
  /** The key this container is the value of, or null for the root and for an element of an array. */
  readonly key: string | null
  readonly column: string | null
  readonly columnDepth: number
}

/**
 * The frame for a container just opened. An array that is a key's value belongs to that column, and
 * so does an array nested directly inside it, which is how a multi-dimensional column arrives.
 */
function openFrame(
  container: "{" | "[",
  parent: Frame | undefined,
  valueKey: string | null,
  depth: number,
): Frame {
  if (container === "[" && parent?.container === "[" && parent.column !== null) {
    return { container, key: valueKey, column: parent.column, columnDepth: parent.columnDepth }
  }
  if (container === "[" && valueKey !== null) {
    return { container, key: valueKey, column: valueKey, columnDepth: depth }
  }
  return { container, key: valueKey, column: null, columnDepth: depth }
}

/** The keys of the `depth` outermost containers: where a row sits in the body. */
function pathTo(frames: readonly Frame[], depth: number): string[] {
  return frames.slice(0, depth).flatMap((frame) => frame.key ?? [])
}

/**
 * Walk the JSON text and report every numeric literal that is the value of a key.
 *
 * One scanner rather than one per caller, because the hard part is shared: tracking string state
 * so a key name written inside a string value is not mistaken for a column.
 */
function forEachKeyedNumber(body: string, visit: (found: KeyedNumber) => void): void {
  let i = 0
  let depth = 0
  let pendingKey: string | null = null
  // The key whose value is being read, so a `[` can tell which column it opens.
  let valueKey: string | null = null
  const frames: Frame[] = []

  while (i < body.length) {
    const ch = body.charAt(i)

    if (ch === QUOTE) {
      const end = endOfString(body, i)
      const raw = body.slice(i, end)
      i = end
      valueKey = null
      pendingKey = nextMeaningfulChar(body, i) === ":" ? readKey(raw) : null
      continue
    }

    if (ch === "{" || ch === "[") {
      frames.push(openFrame(ch, frames[frames.length - 1], valueKey, depth))
      valueKey = null
      depth += 1
      i += 1
      continue
    }

    if (ch === "}" || ch === "]") {
      frames.pop()
      depth -= 1
      i += 1
      continue
    }

    const owner = frames[frames.length - 1]
    if (owner?.container === "[" && owner.column !== null && (ch === "-" || isDigit(ch))) {
      const end = endOfNumber(body, i)
      if (end > i) {
        visit({ key: owner.column, depth: owner.columnDepth, element: true, path: pathTo(frames, owner.columnDepth), start: i, end })
        i = end
        continue
      }
    }

    if (ch === ":") {
      i += 1
      while (i < body.length && WHITESPACE.has(body.charAt(i))) i += 1
      const key = pendingKey
      pendingKey = null
      valueKey = key
      if (key !== null) {
        const end = endOfNumber(body, i)
        if (end > i) {
          visit({ key, depth, element: false, path: pathTo(frames, depth), start: i, end })
          i = end
        }
      }
      continue
    }

    i += 1
  }
}

/**
 * Quote the numeric literals belonging to exact-value columns, so the digits survive the parse.
 *
 * Returns `body` unchanged when there is nothing to do, so the common request pays a scan and no
 * string building.
 */
export function quoteExactNumbers(body: string, fields: ExactFields): string {
  if (Object.keys(fields).length === 0) return body

  // A list response nests rows one level deeper than a single-object response. Columns are only
  // rewritten at row level: an embedded resource can carry a same-named column of another kind,
  // and the select that produced it is not parsed here, so rewriting it would be a guess.
  const rowDepth = firstMeaningfulChar(body) === "[" ? 2 : 1
  return quoteExactNumbersAt(body, (row) => (row.depth === rowDepth ? fields : NO_FIELDS))
}

/** Where a row of a body sits: how deep, and under which keys. */
export type RowPlace = { readonly depth: number; readonly path: readonly string[] }

const NO_FIELDS: ExactFields = {}

/**
 * {@link quoteExactNumbers} for a body that holds rows of more than one table, such as a nested
 * answer: `fieldsAt` says which columns the row at each place has, and a place it gives none for is
 * left as sent.
 */
export function quoteExactNumbersAt(body: string, fieldsAt: (row: RowPlace) => ExactFields): string {
  return rewriteNumbers(body, (found) => {
    const kind = fieldsAt(found)[found.key]
    // An element only counts inside an array column, and a bare value only outside one.
    return kind !== undefined && isArrayKind(kind) === found.element
  }, (literal) => literal)
}

/** Where a numeric literal sits in a body: its key, how deep, and under which keys. */
export type NumberPlace = RowPlace & { readonly key: string; readonly element: boolean }

/**
 * Write each literal `wanted` finds as a JSON string holding `marker` and then the literal, so the
 * digits survive the parse and a string a column held is not mistaken for one. For a value whose
 * column is told by a sibling key the scan cannot rely on seeing first.
 */
export function markNumbersAt(body: string, marker: string, wanted: (place: NumberPlace) => boolean): string {
  return rewriteNumbers(body, wanted, (literal) => marker + literal)
}

/** The body with every literal `wanted` accepts replaced by a string of what `written` makes of it. */
function rewriteNumbers(body: string, wanted: (place: KeyedNumber) => boolean, written: (literal: string) => string): string {
  const spans: KeyedNumber[] = []
  forEachKeyedNumber(body, (found) => { if (wanted(found)) spans.push(found) })
  if (spans.length === 0) return body

  let out = ""
  let cursor = 0
  for (const span of spans) {
    // The literal, verbatim. Trailing zeros and exponents are part of what was sent.
    out += body.slice(cursor, span.start)
    out += JSON.stringify(written(body.slice(span.start, span.end)))
    cursor = span.end
  }
  return out + body.slice(cursor)
}

/**
 * The columns whose literals will not survive `JSON.parse`.
 *
 * The safety net for when column metadata could not be loaded, or does not describe a column.
 * Without it a failed metadata fetch would quietly restore the corruption this module exists to
 * remove. Reports at any depth, since over-reporting here costs a clear error and under-reporting
 * costs a wrong number. A literal inside an array counts, at any nesting depth, and is reported
 * under the column holding the array. Columns registered as exact kinds are quoted before this
 * runs, so they are protected rather than reported.
 */
export function findLossyNumbers(body: string): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  forEachKeyedNumber(body, (found) => {
    if (seen.has(found.key)) return
    if (!isLossy(body.slice(found.start, found.end))) return
    seen.add(found.key)
    names.push(found.key)
  })
  return names
}

/**
 * Convert the quoted values to the types the generated `database.ts` declares.
 *
 * `bigint` columns become native bigints. `numeric` columns stay exact strings, because JavaScript
 * has no native exact decimal, which is why `@supatype/types` declares Decimal and Money `string`.
 */
export function coerceExactKinds(value: unknown, fields: ExactFields): unknown {
  if (Object.keys(fields).length === 0) return value
  if (Array.isArray(value)) return value.map((row) => coerceRow(row, fields))
  return coerceRow(value, fields)
}

/**
 * `JSON.stringify` that does not throw on a bigint.
 *
 * Reading a row and writing it back would otherwise fail the moment the generated types started
 * declaring `bigint`, because `JSON.stringify` refuses to serialise one.
 */
export function stringifyWithBigInts(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item,
  )
}

/**
 * `JSON.stringify` that writes a bigint as a JSON number, digits intact, rather than as a string.
 *
 * For a body whose receiver wants a number: a database function reading `jsonb` tells a number from
 * a string, and refuses the string. {@link stringifyWithBigInts} suits a column, which Postgres
 * casts from text.
 */
export function stringifyWithBigIntLiterals(value: unknown): string {
  // A marker no caller's text will hold, so only the bigints we tagged are unquoted again.
  const marker = `bigint-literal-${Math.random().toString(36).slice(2)}:`
  // A `function` replacer reads the holder's own value: `toJSON` (a common BigInt polyfill) has already
  // turned the `item` it is handed into a string.
  const text = JSON.stringify(value, function (this: Record<string, unknown>, key: string, item: unknown) {
    const original = this[key]
    return typeof original === "bigint" ? `${marker}${original.toString()}` : item
  })
  return text.replace(new RegExp(`"${marker}(-?\\d+)"`, "g"), "$1")
}

function coerceRow(row: unknown, fields: ExactFields): unknown {
  return isJsonObject(row) ? coerceRecordKinds(row, fields) : row
}

/** One row with its bigint columns made native bigints: the same object when none needed it. */
export function coerceRecordKinds(
  source: Record<string, unknown>,
  fields: ExactFields,
): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null

  for (const [name, kind] of Object.entries(fields)) {
    const current = source[name]
    if (kind === "bigint" && typeof current === "string") {
      copy ??= { ...source }
      copy[name] = BigInt(current)
    } else if (kind === "bigint[]" && Array.isArray(current)) {
      copy ??= { ...source }
      copy[name] = bigintsIn(current)
    }
  }

  return copy ?? source
}

function isArrayKind(kind: ExactKind): boolean {
  return kind === "bigint[]" || kind === "numeric[]"
}

/** An array with every quoted element a native bigint, at any depth. Null stays null. */
function bigintsIn(items: readonly unknown[]): unknown[] {
  return items.map((item) => {
    if (typeof item === "string") return BigInt(item)
    return Array.isArray(item) ? bigintsIn(item) : item
  })
}

/** Whether parsing this literal as a double changes the value it names. */
export function isLossy(literal: string): boolean {
  const asNumber = Number(literal)
  if (!Number.isFinite(asNumber)) return true
  // Compared as values rather than as text, so `19.0000` arriving as `19` is not called a loss.
  // It is a type-fidelity problem, and throwing on it would break every project with a money
  // column whose metadata failed to load.
  return normalizeDecimal(literal) !== normalizeDecimal(String(asNumber))
}

/** A literal rewritten as a plain decimal with no exponent and no insignificant zeros. */
function normalizeDecimal(literal: string): string {
  const parts = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(literal)
  if (parts === null) return literal

  const sign = parts[1] ?? ""
  const exponent = parts[4] !== undefined ? Number(parts[4]) : 0
  const integerPart = parts[2] ?? ""
  const fractionPart = parts[3] ?? ""

  let digits = integerPart + fractionPart
  let pointAt = integerPart.length + exponent

  if (pointAt <= 0) {
    digits = "0".repeat(1 - pointAt) + digits
    pointAt = 1
  }
  if (pointAt >= digits.length) {
    digits += "0".repeat(pointAt - digits.length)
  }

  const head = digits.slice(0, pointAt).replace(/^0+(?=\d)/, "")
  const tail = digits.slice(pointAt).replace(/0+$/, "")
  const magnitude = tail === "" ? head : head + "." + tail

  return /^0(\.0*)?$/.test(magnitude) ? "0" : sign + magnitude
}

function firstMeaningfulChar(body: string): string | undefined {
  return nextMeaningfulChar(body, 0)
}

function nextMeaningfulChar(body: string, from: number): string | undefined {
  for (let i = from; i < body.length; i += 1) {
    const ch = body.charAt(i)
    if (!WHITESPACE.has(ch)) return ch
  }
  return undefined
}

/** Index just past the closing quote of the string starting at `start`. */
function endOfString(body: string, start: number): number {
  let i = start + 1
  while (i < body.length) {
    const ch = body[i]
    if (ch === "\\") {
      i += 2
      continue
    }
    if (ch === QUOTE) return i + 1
    i += 1
  }
  return i
}

/** The key a raw JSON string token names, with escapes resolved. */
function readKey(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === "string" ? parsed : null
  } catch {
    return null
  }
}

/** Index just past the JSON number starting at `from`, or `from` when one does not start there. */
function endOfNumber(body: string, from: number): number {
  let i = from
  if (body[i] === "-") i += 1
  const digitsStart = i
  while (i < body.length && isDigit(body.charAt(i))) i += 1
  if (i === digitsStart) return from

  if (body[i] === ".") {
    i += 1
    while (i < body.length && isDigit(body.charAt(i))) i += 1
  }

  if (body[i] === "e" || body[i] === "E") {
    let j = i + 1
    if (body[j] === "+" || body[j] === "-") j += 1
    const expStart = j
    while (j < body.length && isDigit(body.charAt(j))) j += 1
    if (j > expStart) i = j
  }

  return i
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9"
}
