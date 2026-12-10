import { READ_SCOPE, WRITE_SCOPE } from "@supatype/client/bindings"
import { scopesOf } from "./oauth-consent.js"

/**
 * What an account-level MCP grant covers, and how it is written in the scope string the auth server
 * stores: `mcp:read`, `mcp:write` when the grant may change data, `mcp:deploy` when it may also change
 * schema and code (a deploy grant names all three), and one `org:<id>` per organisation.
 */

const ORG_PREFIX = "org:"

/** What choosing the deploy level allows, said where the choice and the grant are shown. */
export const DEPLOY_NOTE = "It may change your schema, hooks and functions. Changes to production still need your approval in Studio."

/** The scope for changing schema, hooks and functions. An access token never carries it. */
export const DEPLOY_SCOPE = "mcp:deploy"

export interface GrantScope {
  readOnly: boolean
  orgIds: string[]
  /** Whether the grant may also change schema, hooks and functions. Absent means no; never in effect with `readOnly`. */
  deploy?: boolean
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => id !== ""))]
}

/** The access and organisations a scope string grants. Unknown scopes and blank `org:` entries are ignored. */
export function parseGrantScope(scope: string): GrantScope {
  const scopes = scopesOf(scope)
  const orgIds = scopes.filter((s) => s.startsWith(ORG_PREFIX)).map((s) => s.slice(ORG_PREFIX.length))
  const deploy = scopes.includes(DEPLOY_SCOPE)
  return { readOnly: !deploy && !scopes.includes(WRITE_SCOPE), orgIds: unique(orgIds), ...(deploy && { deploy }) }
}

/** Whether the grant may change schema and code. A read-only choice never does, whatever `deploy` says. */
export function grantsDeploy(grant: GrantScope): boolean {
  return grant.deploy === true && !grant.readOnly
}

/** The one access scope a grant carries: `mcp:deploy`, else `mcp:write` when it may change data, else `mcp:read`. */
export function grantAccessScope(grant: GrantScope): string {
  if (grantsDeploy(grant)) return DEPLOY_SCOPE
  return grant.readOnly ? READ_SCOPE : WRITE_SCOPE
}

/** The scope string for a grant. Changing implies reading and deploying implies both, so they are always present. */
export function formatGrantScope(grant: GrantScope): string {
  const access = grant.readOnly ? [READ_SCOPE] : [READ_SCOPE, WRITE_SCOPE]
  if (grantsDeploy(grant)) access.push(DEPLOY_SCOPE)
  return [...access, ...unique(grant.orgIds).map((id) => `${ORG_PREFIX}${id}`)].join(" ")
}

/** A choice can be approved only when it names at least one organisation: there is no "all of them". */
export function isConsentChoiceValid(grant: GrantScope): boolean {
  return unique(grant.orgIds).length > 0
}
