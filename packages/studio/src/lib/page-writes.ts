/**
 * The values the framed page has written into the form. A rich text editor reads its value only when
 * it mounts, so a view holding one remounts it when its field takes a value from here.
 */
const written = new WeakSet<object>()

export function markPageWrite(value: unknown): void {
  if (typeof value === "object" && value !== null) written.add(value)
}

export function isPageWrite(value: unknown): boolean {
  return typeof value === "object" && value !== null && written.has(value)
}
