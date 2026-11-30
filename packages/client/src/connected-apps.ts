import { UNREADABLE_RESPONSE, type McpScope, type OAuthGrant } from "./auth-oauth.js"
import type { SupatypeError } from "./errors.js"
import { clientIdentity, describeScopes } from "./mcp-consent.js"

/**
 * What every `ConnectedApps` screen shares: the words, how a grant is named, how a date is shown and
 * which access a new key can be given. A binding owns only how the lists are held and drawn, so the
 * text cannot drift between frameworks.
 */

/** Every sentence the screen says that is not about one app or key. */
export const CONNECTED_APPS_TEXT = {
  appsTitle: "Connected apps",
  appsIntro: "Apps you have let read or change your data. Revoke one to cut it off; it must be approved again to come back.",
  appsEmpty: "No apps are connected to your account.",
  appsLoading: "Loading connected apps...",
  appsLoadFailed: "Could not load your connected apps.",
  appsRevokeFailed: "Could not revoke that app. Try again.",
  keysTitle: "API keys",
  keysIntro: "Keys let a script or an agent without a browser act as you, with the access you choose. Revoke a key to stop it working.",
  keysEmpty: "You have no API keys.",
  keysLoading: "Loading API keys...",
  keysLoadFailed: "Could not load your API keys.",
  keysRevokeFailed: "Could not revoke that key. Try again.",
  keysCreateFailed: "Could not create the key. Try again.",
  nameLabel: "Key name",
  namePlaceholder: "For example: nightly export",
  nameRequired: "Give the key a name.",
  accessLabel: "Access",
  createKey: "Create key",
  creating: "Creating...",
  newKeyTitle: "Your new key",
  newKeyWarning: "Copy it now. You will not see this key again.",
  newKeyLabel: "New API key",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Could not copy. Select the key and copy it yourself.",
  done: "I have copied it",
  revoke: "Revoke",
  revoking: "Revoking...",
  tryAgain: "Try again",
  columnApp: "App",
  columnName: "Name",
  columnAccess: "Access",
  columnGranted: "Approved",
  columnCreated: "Created",
  columnLastUsed: "Last used",
  neverUsed: "Never",
  unknownApp: "An application",
} as const

/** The access a new key can be given, as the choices a person sees. Changing implies reading. */
export const KEY_ACCESS_CHOICES: ReadonlyArray<{ label: string; scopes: McpScope[] }> = [
  { label: describeScopes(["mcp:read"]).join(", "), scopes: ["mcp:read"] },
  { label: describeScopes(["mcp:write"]).join(", "), scopes: ["mcp:read", "mcp:write"] },
]

/** What to call an approved app: its name, else the host it is identified by, else a plain noun. */
export function grantTitle(grant: OAuthGrant): string {
  if (grant.client.name !== "") return grant.client.name
  return clientIdentity(grant.client).host ?? CONNECTED_APPS_TEXT.unknownApp
}

/** A timestamp as a calendar date (UTC), or the text back when it is not a date. Empty stays empty. */
export function shortDate(iso: string): string {
  const when = new Date(iso)
  return Number.isNaN(when.getTime()) ? iso : when.toISOString().slice(0, 10)
}

/** Why a call failed, in words for the person at the screen. `fallback` says what was being done. */
export function connectedAppsFailure(error: SupatypeError, fallback: string): string {
  const { status } = error
  if (status === 401 || status === 403) return "Your sign-in is not valid. Sign in again to continue."
  if (error.code === UNREADABLE_RESPONSE) return "The auth server sent an answer this page could not read. Try again."
  if (status === undefined) return "Could not reach the auth server. Check your connection and try again."
  return fallback
}
