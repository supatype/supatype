/**
 * supatype mcp: an MCP server over stdio for a coding agent, scoped to the project in the current
 * directory. Stdout carries the protocol, so this command prints nothing itself.
 */
import type { Command } from "commander"
import { errorMessage } from "../error-message.js"

export function registerMcp(program: Command): void {
  program
    .command("mcp")
    .description("Start an MCP server over stdio so a coding agent can read this project's schema, diff, status and logs")
    .action(async () => {
      try {
        // Loaded here: the MCP SDK and the bundled docs are not worth reading on every other command.
        const { runMcpServer } = await import("../mcp/server.js")
        await runMcpServer(process.cwd())
      } catch (err) {
        // Stderr: stdout is the protocol.
        console.error(`[supatype] mcp server failed: ${errorMessage(err)}`)
        process.exitCode = 1
      }
    })
}
