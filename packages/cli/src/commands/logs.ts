/**
 * supatype logs: tail logs from the local stack.
 */
import type { Command } from "commander"
import { composeArgs, composeContext, composeServiceNames, type ComposeContext } from "../compose-services.js"
import { askDocker, spawnDocker, DOCKER_QUERY_TIMEOUT_MS } from "../docker-exec.js"
import { error, info } from "../ui/messages.js"

/** How many lines the command and a bounded read start from. */
export const DEFAULT_LOG_TAIL = 100

/**
 * logsArgs builds the compose invocation.
 *
 * Compose is asked for the logs rather than `docker logs <name>`, because the
 * container names are Compose's to choose: the generated file sets no
 * `container_name`, so a container is `<project>-<service>-<n>` and guessing at
 * that name is what left this command tailing containers that never existed.
 */
export function logsArgs(
  base: string[],
  opts: { service?: string; since?: string; follow?: boolean; tail?: number },
): string[] {
  const args = [...base, "logs", "--tail", String(opts.tail ?? DEFAULT_LOG_TAIL)]
  if (opts.follow) args.push("--follow")
  if (opts.since) args.push("--since", opts.since)
  if (opts.service) args.push(opts.service)
  return args
}

/** What a bounded read of the logs may be narrowed by. */
export interface RecentLogsOptions {
  service?: string
  since?: string
  tail?: number
}

/** The stack was not set up, or the service asked for is not one of its services. */
export class LogsRefused extends Error {
  /** `hintIsError`: the command prints the hint as an error line, not as advice. */
  constructor(message: string, readonly hint?: string, readonly hintIsError = false) {
    super(message)
    this.name = "LogsRefused"
  }
}

/** The compose context, or a refusal when no compose file was generated here. */
function requireComposeContext(cwd: string): ComposeContext {
  const ctx = composeContext(cwd)
  if (!ctx) throw new LogsRefused("No generated compose file here.", "Run `supatype self-host compose up` to create the stack.")
  return ctx
}

/** Refuses a service the compose file does not define; an unreadable service list refuses nothing. */
async function requireKnownService(ctx: ComposeContext, service: string | undefined): Promise<void> {
  if (!service) return
  const available = await composeServiceNames(ctx)
  if (available.length > 0 && !available.includes(service)) {
    throw new LogsRefused(`Unknown service: ${service}`, `Available: ${available.join(", ")}`, true)
  }
}

/**
 * The compose context for `supatype logs`, after the checks both front ends share: a compose file
 * exists and the service, when named, is one of its services. Throws {@link LogsRefused}.
 */
export async function logsContext(cwd: string, service: string | undefined): Promise<ComposeContext> {
  const ctx = requireComposeContext(cwd)
  await requireKnownService(ctx, service)
  return ctx
}

/**
 * The last lines of the local stack's logs, captured and never followed. Throws {@link LogsRefused}
 * for a missing stack or service, and an Error carrying Docker's own message when compose fails.
 */
export async function recentLogs(cwd: string, opts: RecentLogsOptions): Promise<string> {
  const ctx = await logsContext(cwd, opts.service)
  const answer = await askDocker(logsArgs(composeArgs(ctx), { ...opts, follow: false }), { timeoutMs: DOCKER_QUERY_TIMEOUT_MS })
  if (answer.missing) throw new Error("Docker not found. Ensure Docker is installed and running.")
  if (answer.timedOut) throw new Error("Docker did not answer in time.")
  if (answer.status !== 0) throw new Error(answer.stderr.trim() || answer.error || `docker compose logs exited with ${String(answer.status)}`)
  // Compose writes a service's own stderr to stderr, so both belong to the logs.
  return [answer.stdout, answer.stderr].filter((part) => part !== "").join("\n")
}

export function registerLogs(program: Command): void {
  program
    .command("logs")
    .description("Tail logs from the local stack")
    .option("--service <name>", "Filter to a single service")
    .option("--since <duration>", "Show logs since duration (e.g. 5m, 1h)", "5m")
    .option("-f, --follow", "Follow log output", true)
    .action(async (opts: { service?: string; since?: string; follow?: boolean }) => {
      let ctx: ComposeContext
      try {
        ctx = await logsContext(process.cwd(), opts.service)
      } catch (err) {
        if (!(err instanceof LogsRefused)) throw err
        error(err.message)
        if (err.hint !== undefined) (err.hintIsError ? error : info)(err.hint)
        process.exit(1)
      }

      // Followed until the person stops it, so no limit (docker-exec.ts).
      const child = spawnDocker(logsArgs(composeArgs(ctx), opts), { stdio: "inherit" })
      child.on("error", () => {
        error("Docker not found. Ensure Docker is installed and running.")
        process.exit(1)
      })
    })
}
