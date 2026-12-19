/**
 * The small pieces every rendered statement is built from.
 *
 * Every value a caller supplies goes out as a bound parameter. The only caller text that becomes SQL
 * text is a name, and a name is always quoted here, so it can only ever be read as a name.
 */

/** `name` as a quoted identifier: `posts` becomes `"posts"`, and a double quote inside is doubled. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/** `schema.table`, both quoted. */
export function qualified(schema: string, table: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(table)}`
}

/** A string literal, for the few places a value is part of an expression's shape rather than data. */
export function quoteLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`
}

/** One statement: its text and the values its `$n` placeholders stand for. */
export interface Statement {
  readonly text: string
  readonly values: readonly unknown[]
}

/** Collects the values of one statement and hands out their placeholders in order. */
export class Params {
  readonly values: unknown[] = []

  /** The placeholder for `value`: `$1` for the first value added, `$2` for the next. */
  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

/** Raised for a query the server client cannot render. Turned into a `{ data, error }` result before it reaches the caller. */
export class RenderError extends Error {
  readonly code: string
  readonly status: number

  constructor(message: string, code = "PGRST100", status = 400) {
    super(message)
    this.name = "RenderError"
    this.code = code
    this.status = status
  }
}
