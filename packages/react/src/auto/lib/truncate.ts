/**
 * `text` cut to at most `max` characters, ending in one ellipsis, with no space left before it.
 * Text that fits, and a `max` of 0 or less, are returned as they are.
 */
export function truncate(text: string, max: number): string {
  if (max <= 0 || text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}
