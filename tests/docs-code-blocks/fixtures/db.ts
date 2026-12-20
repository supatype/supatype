/**
 * The reader's server client module from the server client page, imported as `./db`.
 */
import { createDatabaseClient } from "@supatype/server"
import type { AugmentedDatabase } from "@supatype/client"
import "../supatype/generated/client"

export const db = createDatabaseClient<AugmentedDatabase>({
  connectionString: process.env.DATABASE_URL,
  url: process.env.SUPATYPE_URL,
  anonKey: process.env.SUPATYPE_ANON_KEY,
})
