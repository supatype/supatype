/**
 * Changes auto save could not write when their record was left (a value that does not pass, a
 * refusal, no connection). They are kept for as long as the page is open and put back into the form
 * when the record is opened again, so leaving never drops them.
 */
const kept = new Map<string, Record<string, unknown>>()

export function holdEdits(key: string, values: Record<string, unknown>): void {
  if (Object.keys(values).length > 0) kept.set(key, values)
}

/** The changes kept for `key`, which are then forgotten; null when there are none. */
export function takeEdits(key: string): Record<string, unknown> | null {
  const values = kept.get(key) ?? null
  kept.delete(key)
  return values
}
