import { isRecord } from "../blocks/data"
import { supatype } from "./client"

/** The public address of a stored picture, or null when the value names none. */
export function imageUrl(value: unknown): string | null {
  if (supatype === null || !isRecord(value)) return null
  const { bucket, path } = value
  if (typeof bucket !== "string" || typeof path !== "string" || bucket === "" || path === "") return null
  return supatype.storage.from(bucket).getPublicUrl(path).data.publicUrl
}
