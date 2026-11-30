import type { Component } from "svelte"
import type { McpConsentProps } from "./mcp-consent-types.js"

/**
 * The one screen where a person approves or denies an app asking to connect, such as an MCP client
 * asking for access to an app's data. Unstyled: semantic markup under stable `supatype-mcp-consent`
 * class names and no inline styles, so it works under a strict CSP.
 */
declare const McpConsent: Component<McpConsentProps>
export default McpConsent
