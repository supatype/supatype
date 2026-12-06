/** A value as the text of an input box: nothing is empty, anything else is itself. */
export function textOf(value: unknown): string {
  return value === null || value === undefined ? "" : String(value)
}

/** A value that is text, or empty when it is anything else. */
export function stringOf(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/** An error's own words, or `fallback` for a thrown value that is not an error. */
export function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback
}
