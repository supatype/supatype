/**
 * Reading values from outside the program: a stored column, a response body, text a person typed.
 * `JSON.parse` and `res.json()` give `unknown` here, and a value is narrowed by a guard rather than
 * a cast.
 */

/** True for a JSON object: not null, not an array. */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isString(value: unknown): value is string {
  return typeof value === "string"
}
