/** How the `supatype db check` probes read a database: rows checked against the shape they expect. */

import type { Guard } from "@supatype/shared"
import type { UnknownRow } from "./db-rows.js"

export type QueryFn = (sql: string, params?: unknown[]) => Promise<UnknownRow[]>

/**
 * The rows of `sql`, each checked by `guard`. A row it refuses is a catalog answering in a shape
 * this check was not written for, which is worth stopping on rather than reporting from.
 */
export async function queryAs<T>(q: QueryFn, guard: Guard<T>, sql: string, params: unknown[] = []): Promise<T[]> {
  const rows: unknown[] = await q(sql, params)
  if (!rows.every(guard)) throw new Error(`Preflight probe returned a row it cannot read: ${sql}`)
  return rows
}

/** The one row of a probe that always returns exactly one. */
export async function queryOne<T>(q: QueryFn, guard: Guard<T>, sql: string, params: unknown[] = []): Promise<T> {
  const [row] = await queryAs(q, guard, sql, params)
  if (row === undefined) throw new Error(`Preflight probe returned no rows: ${sql}`)
  return row
}

/** Quote an identifier for inclusion in emitted SQL. */
export function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

/** Quote a string for inclusion in emitted SQL. */
export function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}
