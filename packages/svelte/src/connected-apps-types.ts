import type { ConnectedAppsApi } from "@supatype/client/bindings"

export type { ConnectedAppsApi }

export interface ConnectedAppsProps {
  /** `client.auth`. */
  api: ConnectedAppsApi
}
