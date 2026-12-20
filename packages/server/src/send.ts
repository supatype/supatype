/**
 * Sending a rendered statement and reading what it answered, shared by every builder.
 */
import { SupatypeError } from "@supatype/client"
import { isJsonObject } from "@supatype/client/internal"
import { errorFrom } from "./errors.js"
import type { SchemaFacts } from "./relations.js"
import type { Connection, StatementResult } from "./session.js"
import type { Statement } from "./sql.js"

/** A `{ data, error }` result reporting `error`. */
export function failed(error: SupatypeError): { data: null; error: SupatypeError; count: null } {
  return { data: null, error, count: null }
}

/** The JSON text a rendered statement answers with. */
export function bodyOf(result: StatementResult & { ok: true }): string {
  const body = result.rows[0]?.["body"]
  return typeof body === "string" ? body : "[]"
}

/** Renders with the schema's facts and sends it. A query this client cannot express answers its error. */
export async function send(connection: Connection, render: (facts: SchemaFacts) => Statement): Promise<StatementResult> {
  let statement: Statement
  try {
    statement = render(await connection.facts())
  } catch (thrown) {
    return { ok: false, error: errorFrom(thrown) }
  }
  return connection.statement(statement)
}

/** The boundary where a row read as JSON becomes the row type the caller asked for. Nothing checks the columns. */
export function isCallerRow<TRow>(value: unknown): value is TRow {
  return isJsonObject(value)
}
