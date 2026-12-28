import { createContext, useContext } from "react"
import type { SupatypeClient } from "@supatype/client"
import { usePlatform } from "./usePlatform.js"
import { bindEnvironment } from "../lib/studio-environment.js"

export const AdminClientContext = createContext<SupatypeClient | null>(null)

/** Direct API client for auth (not `/studio/proxy`). Set by {@link StudioAccessGate}. */
export const StudioAuthClientContext = createContext<SupatypeClient | null>(null)

/**
 * The admin client, bound to the environment the host says Studio is open on, so every raw request
 * made as this client names it (`studio-environment.ts`).
 */
export function useAdminClient(): SupatypeClient {
  const client = useContext(AdminClientContext)
  const { environment } = usePlatform()
  if (!client) {
    throw new Error("useAdminClient must be used within an AdminClientProvider")
  }
  bindEnvironment(client, environment)
  return client
}
