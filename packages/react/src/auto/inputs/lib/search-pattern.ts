/** `text` as a LIKE pattern matching only itself: a backslash, `%` and `_` escaped with a backslash, LIKE's default escape. */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** A pattern matching any value that contains `text`, every character of it read literally. */
export function containsPattern(text: string): string {
  return `%${likeLiteral(text)}%`
}
