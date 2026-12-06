/** Joins class names, leaving out what is false, null or undefined. Colours come from the parts, never from here. */
export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter((c) => c !== false && c !== null && c !== undefined && c !== "").join(" ")
}
