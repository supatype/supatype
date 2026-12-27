/**
 * Reading a row the SQL proxy answered with, and writing a value into the SQL it is sent. The proxy
 * decodes rows differently on each host (numbers may be text, jsonb may be text), so a mapper
 * converts rather than assumes.
 */

/** A string as a SQL literal. */
export function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value)
}

export function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : str(value)
}

export function flag(value: unknown): boolean {
  return value === true || value === "t" || value === "true"
}

/** A jsonb column as the proxy hands it back: decoded, or as text. */
export function jsonColumn(value: unknown): unknown {
  if (typeof value !== "string") return value
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed
  } catch {
    return value
  }
}
