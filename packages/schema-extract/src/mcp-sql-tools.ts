/**
 * The SQL side of custom app MCP tools (spec 4.2 and 4.3): what the CLI can say about a tool's SQL
 * without a database, and the engine capability a schema with one needs.
 *
 * The CLI has no SQL parser, so {@link checkOneSelect} reads the text lexically: comments, quoted
 * text and dollar-quoted text are set aside, and what is left must be one statement that starts with
 * `select` or `with` and names no word that writes. It is the cheap early refusal; the engine
 * creates the function with a read-only body and reads what it calls, which is the real check.
 */
import type { EngineMcpToolAst } from "./schema-ast-v2.js"

/** The first engine release that creates `supatype_mcp` functions from a schema's SQL tools. */
export const ENGINE_MIN_FOR_MCP_SQL_TOOLS = "0.13.0"

/** The engine feature a schema's SQL tools need, shaped as the CLI's ownership gate takes a need. */
export interface McpSqlToolsNeed {
  feature: "mcp_sql_tools"
  flag: string
}

/** What a schema's SQL tools need of the engine, or nothing when it declares none. */
export function mcpSqlToolsNeed(tools: readonly EngineMcpToolAst[] | undefined): McpSqlToolsNeed[] {
  if (tools === undefined || tools.length === 0) return []
  return [{ feature: "mcp_sql_tools", flag: `SQL tools (${tools.map((tool) => tool.name).join(", ")})` }]
}

/** The message for an engine without `mcp_sql_tools` (spec 16, case 5.1). */
export const MCP_SQL_TOOLS_ENGINE_REFUSAL = `SQL tools need schema engine ${ENGINE_MIN_FOR_MCP_SQL_TOOLS} or later. Run supatype update`

/** The message for a server whose engine lacks it, which `supatype update` does not fix. */
export const MCP_SQL_TOOLS_SERVER_REFUSAL = `SQL tools need a server running schema engine ${ENGINE_MIN_FOR_MCP_SQL_TOOLS} or later. Update the server`

/** Words that write, or leave the statement, wherever they appear outside text and comments. */
const WRITING_WORDS = new Set(["insert", "update", "delete", "merge", "truncate", "into"])

/** `text` with comments and the insides of quoted text replaced by spaces, so only SQL remains. */
function withoutTextAndComments(text: string): string {
  let out = ""
  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    const skipped = skipAt(rest)
    if (skipped > 0) {
      out += " "
      i += skipped
    } else {
      out += text.charAt(i)
      i += 1
    }
  }
  return out
}

/** How many characters of `rest` a comment or quoted text at its start covers, else 0. */
function skipAt(rest: string): number {
  if (rest.startsWith("--")) {
    const end = rest.indexOf("\n")
    return end === -1 ? rest.length : end
  }
  if (rest.startsWith("/*")) {
    const end = rest.indexOf("*/", 2)
    return end === -1 ? rest.length : end + 2
  }
  const dollar = /^\$[A-Za-z_]*\$/.exec(rest)?.[0]
  if (dollar !== undefined) {
    const end = rest.indexOf(dollar, dollar.length)
    return end === -1 ? rest.length : end + dollar.length
  }
  const quote = rest.charAt(0)
  if (quote === "'" || quote === '"') return quotedLength(rest, quote)
  return 0
}

/** The length of the quoted text at the start of `rest`, a doubled quote being one inside it. */
function quotedLength(rest: string, quote: string): number {
  let i = 1
  while (i < rest.length) {
    if (rest.charAt(i) === quote) {
      if (rest.charAt(i + 1) !== quote) return i + 1
      i += 1
    }
    i += 1
  }
  return rest.length
}

/** True when `sql` is one `SELECT` or `WITH ... SELECT` that names no writing word. */
export function checkOneSelect(sql: string): boolean {
  const bare = withoutTextAndComments(sql).trim().replace(/;\s*$/, "")
  if (bare === "" || bare.includes(";")) return false
  const words = bare.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []
  const first = words[0]
  if (first !== "select" && first !== "with") return false
  return !words.some((word) => WRITING_WORDS.has(word))
}
