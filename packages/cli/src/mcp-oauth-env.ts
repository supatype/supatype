/**
 * The auth server's OAuth settings that name the two MCP resources: the Studio MCP at `/mcp` and the
 * app MCP at `/mcp/v1`. Which resources tokens may be issued for, where each resource's approval
 * page is, and which resources refuse self-registered clients.
 */
import { composeLiteral } from "./compose-host-path.js"
import type { SupatypeProjectConfig } from "./project-config.js"

/** The Studio MCP's resource, the project's API URL plus `/mcp`. */
export function studioMcpResource(publicApiUrl: string): string {
  return `${publicApiUrl}/mcp`
}

/** The app MCP's resource, the project's API URL plus `/mcp/v1`. */
export function appMcpResource(publicApiUrl: string): string {
  return `${publicApiUrl}/mcp/v1`
}

/**
 * A value that becomes one half of a `resource=url` pair in a compose file: a comma would end the
 * pair early, and a dollar would be read as a compose reference.
 */
function pairSafe(url: string): string {
  return composeLiteral(url.replaceAll(",", "%2C"))
}

/**
 * Each resource's approval page. Studio's resource goes to Studio's page. The app resource goes to
 * `mcp.app.consentUrl` when the app hosts its own page (any origin: the server accepts the origin of
 * every page listed here), else to the default page the auth server serves under `/auth/v1`.
 */
export function authorizationPages(config: SupatypeProjectConfig, publicApiUrl: string): string {
  const custom = config.mcp?.app?.consentUrl
  const appPage = custom === undefined ? `${publicApiUrl}/auth/v1/oauth/consent` : pairSafe(custom)
  return [
    `${studioMcpResource(publicApiUrl)}=${publicApiUrl}/studio/oauth/consent`,
    `${appMcpResource(publicApiUrl)}=${appPage}`,
  ].join(",")
}

/**
 * The `SUPATYPE_OAUTH_SERVER_*` lines for the auth server's compose block, each indented as an
 * environment entry. Dynamic registration is refused for the app resource only when the config
 * switches it off; Studio's resource is never listed.
 */
export function mcpOauthServerEnv(config: SupatypeProjectConfig, publicApiUrl: string): string {
  const lines = [
    `      SUPATYPE_OAUTH_SERVER_ALLOWED_RESOURCES: ${studioMcpResource(publicApiUrl)},${appMcpResource(publicApiUrl)}`,
    `      SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PAGES: ${JSON.stringify(authorizationPages(config, publicApiUrl))}`,
  ]
  if (config.mcp?.app?.dynamicRegistration === false) {
    lines.push(`      SUPATYPE_OAUTH_SERVER_DYNAMIC_REGISTRATION_RESOURCES: ${appMcpResource(publicApiUrl)}`)
  }
  return `${lines.join("\n")}\n`
}
