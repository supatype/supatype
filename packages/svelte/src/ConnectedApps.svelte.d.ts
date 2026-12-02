import type { Component } from "svelte"
import type { ConnectedAppsProps } from "./connected-apps-types.js"

/**
 * The signed-in user's approved apps and MCP API keys, each with Revoke, and a way to make a key.
 * A new key's secret is shown once. Unstyled: semantic markup under stable `supatype-connected-apps`
 * class names and no inline styles, so it works under a strict CSP.
 */
declare const ConnectedApps: Component<ConnectedAppsProps>
export default ConnectedApps
