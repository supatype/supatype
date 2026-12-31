/**
 * JSON taken apart without reading its values: each stays the text the server sent, so a number too
 * long for a double comes through with every digit. The text given must already be valid JSON.
 */

/** An object's members, in order: each name and its value's text. */
export type RawRow = Map<string, string>

const SPACE = /\s/

function skipSpace(text: string, at: number): number {
  let next = at
  while (SPACE.test(text.charAt(next))) next += 1
  return next
}

/** Where the string opening at `at` ends, one past its closing quote. */
function stringEnd(text: string, at: number): number {
  let next = at + 1
  while (next < text.length && text[next] !== '"') next += text[next] === "\\" ? 2 : 1
  return next + 1
}

/** Where the value starting at `at` ends. */
function valueEnd(text: string, at: number): number {
  let depth = 0
  let next = at
  while (next < text.length) {
    const char = text.charAt(next)
    if (char === '"') {
      next = stringEnd(text, next)
      if (depth === 0) return next
      continue
    }
    if (char === "{" || char === "[") depth += 1
    else if (char === "}" || char === "]") {
      if (depth === 0) return next
      depth -= 1
      if (depth === 0) return next + 1
    } else if (depth === 0 && (char === "," || SPACE.test(char))) return next
    next += 1
  }
  return next
}

/** The comma separated parts inside the brackets of `text`, each read by `part` from where it starts to where it ends. */
function parts(text: string, part: (at: number) => number): void {
  let at = skipSpace(text, skipSpace(text, 0) + 1)
  while (at < text.length && text[at] !== "]" && text[at] !== "}") {
    at = skipSpace(text, part(at))
    if (text[at] === ",") at = skipSpace(text, at + 1)
  }
}

export function rawRow(text: string): RawRow {
  const row: RawRow = new Map()
  parts(text, (at) => {
    const nameEnd = stringEnd(text, at)
    const valueAt = skipSpace(text, skipSpace(text, nameEnd) + 1)
    const end = valueEnd(text, valueAt)
    row.set(String(JSON.parse(text.slice(at, nameEnd))), text.slice(valueAt, end))
    return end
  })
  return row
}

/** The rows of an answer: a list of objects, or the one object a `single()` read asks for. Null for anything else. */
export function rawRows(body: string): { rows: RawRow[]; single: boolean } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  const isRow = (value: unknown): boolean => typeof value === "object" && value !== null && !Array.isArray(value)
  if (isRow(parsed)) return { rows: [rawRow(body)], single: true }
  if (!Array.isArray(parsed) || !parsed.every(isRow)) return null
  const rows: RawRow[] = []
  parts(body, (at) => {
    const end = valueEnd(body, at)
    rows.push(rawRow(body.slice(at, end)))
    return end
  })
  return { rows, single: false }
}

export function writeRows(rows: readonly RawRow[], single: boolean): string {
  const written = rows.map((row) => `{${[...row].map(([name, value]) => `${JSON.stringify(name)}:${value}`).join(",")}}`)
  return single ? (written[0] ?? "null") : `[${written.join(",")}]`
}
