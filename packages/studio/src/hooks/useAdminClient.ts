import { createContext, useContext } from "react"
import type { SupatypeClient } from "@supatype/client"
import { usePlatform } from "./usePlatform.js"
import { useConnection } from "./useConnection.js"
import { bindEnvironment, bindPublicApi } from "../lib/studio-environment.js"

export const AdminClientContext = createContext<SupatypeClient | null>(null)

/** Direct API client for auth (not `/studio/proxy`). Set by {@link StudioAccessGate}. */
export const StudioAuthClientContext = createContext<SupatypeClient | null>(null)

/**
 * The admin client, or null where none is provided, bound to the environment the host says Studio is
 * open on: every raw request made as this client names it, and every link a browser opens by itself
 * goes to that environment's public API (`studio-environment.ts`). A self-host host names none.
 */
export function useOptionalAdminClient(): SupatypeClient | null {
  const client = useContext(AdminClientContext)
  const { environment } = usePlatform()
  const connection = useConnection()
  if (client !== null) {
    bindEnvironment(client, environment)
    bindPublicApi(client, environment === undefined ? undefined : connection?.apiUrl)
  }
  return client
}

/** {@link useOptionalAdminClient}, for a view that cannot do without the client. */
export function useAdminClient(): SupatypeClient {
  const client = useOptionalAdminClient()
  if (!client) {
    throw new Error("useAdminClient must be used within an AdminClientProvider")
  }
  return client
}
