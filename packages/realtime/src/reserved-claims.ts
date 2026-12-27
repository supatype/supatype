/**
 * The claim namespace Supatype keeps for itself. `supatype_studio` admits a request to every row of
 * every managed table, so the gateway refuses these claims on the data plane unless its own Studio
 * proxy is forwarding the request. It cannot read a token sent inside a socket, and Studio's proxy
 * forwards realtime with the caller's own token, so nothing legitimate brings one here.
 *
 * The matching mirrors the gateway (supatype-auth `internal/studioctx`): with the `u` flag, `i` uses
 * Unicode case folding, so `SUPATYPE_studio` and a leading U+017F (long s) are reserved too.
 */
const RESERVED_CLAIM = /^supatype_/iu

/**
 * Names the app MCP tool a function's token was minted for. It grants nothing and the gateway lets
 * it through, so a function can use its token here too. Exact name only: a look-alike is refused.
 */
const TOOL_CLAIM = "supatype_mcp_tool"

/** True when a payload has a top-level claim that only Supatype's own gateway may act on. */
export function hasReservedClaim(payload: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(payload).some((name) => name !== TOOL_CLAIM && RESERVED_CLAIM.test(name))
}
