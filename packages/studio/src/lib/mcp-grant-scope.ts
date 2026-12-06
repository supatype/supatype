import { READ_SCOPE, WRITE_SCOPE } from "@supatype/client/bindings"
import { scopesOf } from "./oauth-consent.js"

/**
 * What an account-level MCP grant covers, and how it is written in the scope string the auth server
 * stores: `mcp:read`, `mcp:write` when the grant may change data, and one `org:<id>` per organisation.
 */

const ORG_PREFIX = "org:"

export interface GrantScope {
  readOnly: boolean
  orgIds: string[]
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => id !== ""))]
}

/** The access and organisations a scope string grants. Unknown scopes and blank `org:` entries are ignored. */
export function parseGrantScope(scope: string): GrantScope {
  const scopes = scopesOf(scope)
  const orgIds = scopes.filter((s) => s.startsWith(ORG_PREFIX)).map((s) => s.slice(ORG_PREFIX.length))
  return { readOnly: !scopes.includes(WRITE_SCOPE), orgIds: unique(orgIds) }
}

/** The one access scope a grant carries: `mcp:write` when it may change data, else `mcp:read`. */
export function grantAccessScope(grant: GrantScope): string {
  return grant.readOnly ? READ_SCOPE : WRITE_SCOPE
}

/** The scope string for a grant. Changing implies reading, so `mcp:read` is always present. */
export function formatGrantScope(grant: GrantScope): string {
  const access = grant.readOnly ? [READ_SCOPE] : [READ_SCOPE, WRITE_SCOPE]
  return [...access, ...unique(grant.orgIds).map((id) => `${ORG_PREFIX}${id}`)].join(" ")
}

/** A choice can be approved only when it names at least one organisation: there is no "all of them". */
export function isConsentChoiceValid(grant: GrantScope): boolean {
  return unique(grant.orgIds).length > 0
}
