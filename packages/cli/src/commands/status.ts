/**
 * supatype status: show linked target or local stack state.
 */
import type { Command } from "commander"
import { errorMessage, redact } from "../error-message.js"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { composeContext, composeServices, type ComposeService } from "../compose-services.js"
import { localPublicApiUrl } from "../local-gateway.js"
import { loadLocalEnvironment, loadProjectLink } from "../link.js"
import { hostDatabaseUrl, resolveTarget, targetStatus } from "../resolve-target.js"
import { error, info, plain, warn } from "../ui/messages.js"
import { isJsonObject } from "@supatype/shared"
import type { SupatypeProjectConfig } from "../config.js"

/** What a linked or local-mode target says about itself, and what asking it for more went wrong with. */
export interface LinkedStatus {
  mode: string
  environment: string
  projectRef: string
  api: string
  functions?: string[]
  deploymentId?: string
  controlPlane?: string
  /** Why the remote status could not be fetched, when it could not. */
  remoteError?: string
}

/** The local Docker stack: absent compose file, or its services and where they can be reached. */
export type LocalStackStatus =
  | { compose: false }
  | {
      compose: true
      projectName: string
      services: ComposeService[]
      runningCount: number
      /** Only when a service runs. */
      apiUrl?: string
      database?: string
      environmentFile: boolean
    }

/** Everything `supatype status` reports. */
export interface ProjectStatus {
  linked?: LinkedStatus
  /** Absent when a remote target is the whole answer. */
  local?: LocalStackStatus
}

export function registerStatus(program: Command): void {
  program
    .command("status")
    .description("Show linked target status or local stack services")
    .option("--env <name>", "Target environment when linked")
    .action(async (opts: { env?: string }) => {
      try {
        printStatus(await collectStatus(process.cwd(), opts))
      } catch (err) {
        error(errorMessage(err))
        process.exitCode = 1
      }
    })
}

/**
 * The data `supatype status` prints. Throws when the target cannot be resolved; a remote that does
 * not answer is reported in `linked.remoteError` instead. Prints nothing.
 */
export async function collectStatus(cwd: string, opts: { env?: string }): Promise<ProjectStatus> {
  const status: ProjectStatus = {}
  if (loadProjectLink(cwd) || loadLocalEnvironment(cwd)) {
    const target = resolveTarget(cwd, { env: opts.env })
    if (target.mode !== "direct") {
      status.linked = await linkedStatus(target)
      // The local stack's services follow its functions: only the functions were listed,
      // where the help promised services (issue 79). A remote stack is not this machine's.
      if (target.mode !== "local") return status
    }
  }
  status.local = await localStackStatus(cwd)
  return status
}

function functionNames(functions: unknown[]): string[] {
  const names: string[] = []
  for (const fn of functions) {
    const name = typeof fn === "string" ? fn : isJsonObject(fn) ? fn["name"] : undefined
    if (name) names.push(String(name))
  }
  return names
}

async function linkedStatus(target: ReturnType<typeof resolveTarget>): Promise<LinkedStatus> {
  const linked: LinkedStatus = {
    mode: target.mode,
    environment: target.environment,
    projectRef: target.projectRef,
    api: `${target.apiBaseUrl}${target.apiPrefix}`,
  }
  try {
    const answer = await targetStatus(target)
    const data = isJsonObject(answer) ? answer : {}
    const functions = data["functions"]
    if (Array.isArray(functions)) linked.functions = functionNames(functions)
    if (data["deploymentId"]) linked.deploymentId = String(data["deploymentId"])
    if (data["controlPlane"]) linked.controlPlane = String(data["controlPlane"])
  } catch (err) {
    linked.remoteError = errorMessage(err)
  }
  return linked
}

/**
 * What the stack is actually running.
 *
 * It asks Docker rather than checking a list of container names held here. The
 * list this replaced named containers the compose file does not create, and
 * omitted every one it does, so the command described an eight-service stack
 * that has not existed since those services moved in-process behind
 * supatype-server.
 */
async function localStackStatus(cwd: string): Promise<LocalStackStatus> {
  const ctx = composeContext(cwd)
  if (!ctx) return { compose: false }

  const services = await composeServices(ctx)
  const runningCount = services.filter((svc) => svc.state === "running").length
  const status: LocalStackStatus = {
    compose: true,
    projectName: ctx.projectName,
    services,
    runningCount,
    environmentFile: existsSync(resolve(cwd, ".supatype/environment.json")),
  }
  if (runningCount > 0) {
    status.apiUrl = loadLocalEnvironment(cwd)?.apiUrl ?? localPublicApiUrl(cwd)
    const database = ctx.config && hostDatabase(cwd, ctx.config)
    if (database !== undefined) status.database = database
  }
  return status
}

/** `supatype status` as text. */
export function printStatus(status: ProjectStatus): void {
  if (status.linked) printLinkedStatus(status.linked)
  if (status.local) printLocalStackStatus(status.local)
}

function printLinkedStatus(linked: LinkedStatus): void {
  info(`Target: ${linked.mode} (${linked.environment})`)
  info(`Project: ${linked.projectRef}`)
  info(`API: ${linked.api}`)
  plain()

  if (linked.functions) {
    plain(`Functions (${linked.functions.length}):`)
    for (const name of linked.functions) plain(`  • ${name}`)
    plain()
  }
  if (linked.deploymentId) info(`Active deployment: ${linked.deploymentId}`)
  if (linked.controlPlane) info(`Control plane: ${linked.controlPlane}`)
  if (linked.remoteError !== undefined) warn(`Could not fetch remote status: ${linked.remoteError}`)
}

function printLocalStackStatus(local: LocalStackStatus): void {
  if (!local.compose) {
    plain("Supatype local stack\n")
    info("No generated compose file here.")
    info("Run `supatype self-host compose up` to create the stack, or `supatype dev`,")
    info("which runs the development stack outside Docker.")
    return
  }

  plain(`Supatype local stack (${local.projectName})\n`)
  if (local.services.length === 0) {
    info("No containers yet. Start the stack with `supatype self-host compose up`.")
    return
  }

  const width = Math.max(...local.services.map((svc) => svc.service.length))
  for (const svc of local.services) {
    const icon = svc.state === "running" ? "●" : svc.state === "exited" ? "○" : "✕"
    const ports = svc.ports ? `  ${svc.ports}` : ""
    plain(`  ${icon} ${svc.service.padEnd(width)}  ${svc.state.padEnd(10)}${ports}`)
  }
  plain(`\n${local.runningCount}/${local.services.length} services running`)

  if (local.apiUrl !== undefined) plain(`\nAPI URL:    ${local.apiUrl}`)
  if (local.database !== undefined) plain(`Database:   ${local.database}`)
  if (local.environmentFile) {
    plain("\nLocal environment file: .supatype/environment.json")
    info("Link remote ops: supatype link --url <api> --token $SERVICE_ROLE_KEY")
  }
}

/**
 * The database as a program on this machine connects to it, without its password, or undefined
 * when none can be named. Not environment.json's URL: that one is the db container's name inside the
 * stack, and it was printed with the superuser's password in it (issue 80), in the output people
 * paste into an issue.
 */
function hostDatabase(cwd: string, config: SupatypeProjectConfig): string | undefined {
  try {
    return redact(hostDatabaseUrl(cwd, config))
  } catch {
    // DsnNotFound: no database can be named, so the line is left out.
    return undefined
  }
}
