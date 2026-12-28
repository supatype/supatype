/**
 * Whose work a deploy is, read from the `via` Cloud records for it (the last push, each function).
 * Only the sources known not to be an agent's are left unguarded, so one this CLI has never heard of
 * is guarded. A migration's `pushedVia` is the engine's channel, a different vocabulary: not for this.
 */
const NOT_AN_AGENT: ReadonlySet<string> = new Set(["cli", "github"])

const AGENT_NAMES: ReadonlyMap<string, string> = new Map([
  ["mcp", "the hosted MCP"],
  ["builder", "the Supatype app builder"],
])

/** Whether `source` is an agent's. A deploy that records none is not. */
export function isAgentSource(source: string | null | undefined): source is string {
  return source !== null && source !== undefined && !NOT_AN_AGENT.has(source)
}

/** What a refusal calls the agent. `agent` is Cloud's name for the true source, beside `source`. */
export function agentName(source: string, agent?: string | null): string {
  return AGENT_NAMES.get(agent ?? source) ?? "another agent"
}

/** Several agents' names as one phrase, each once. */
export function joinAgentNames(names: readonly string[]): string {
  return [...new Set(names)].join(" and ")
}
