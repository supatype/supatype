import { createClient } from "../../supatype/generated/client"
import { env } from "./env"

/** The project this site reads from, or null when none is configured. */
export const supatype =
  env.url === "" || env.anonKey === "" ? null : createClient({ url: env.url, anonKey: env.anonKey, auth: { persistSession: false } })
