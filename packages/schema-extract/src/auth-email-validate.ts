/** The shape check for `auth.email` in supatype.config.ts, shared with the Cloud compile image. */
import { isJsonObject } from "@supatype/shared"

/** `auth.email`, when present, is an object whose `enabled` and `enableConfirmations` are booleans. */
export function validateAuthEmail(cfg: Record<string, unknown>, filename: string): void {
  const auth = cfg["auth"]
  if (!isJsonObject(auth)) return
  const email = auth["email"]
  if (email === undefined) return
  if (!isJsonObject(email)) {
    throw new Error(`${filename}: auth.email must be an object`)
  }
  for (const key of ["enabled", "enableConfirmations"]) {
    const flag = email[key]
    if (flag !== undefined && typeof flag !== "boolean") {
      throw new Error(`${filename}: auth.email.${key} must be true or false`)
    }
  }
}