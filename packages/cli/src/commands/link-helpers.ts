import type { Command } from "commander"
import { loadConfig } from "../config.js"
import { pickApiUrl, trimApiUrl } from "../api-url.js"
import { envAccessToken, loadCloudCredentials } from "../cloud-credentials.js"
import { readEnvFile } from "../env-file.js"
import {
  assertLinkCompatible,
  createCloudLink,
  createSelfHostLink,
  describeLink,
  LinkConflictError,
  loadProjectLink,
  resolveEnvironmentName,
  saveProjectLink,
  unlinkProject,
  type ProjectLink,
} from "../link.js"
import { ensureSupatypeGitignore, warnIfLinkNotGitignored } from "../gitignore.js"
import { targetFetch } from "../target-client.js"
import { localLinkLabel } from "../local-gateway.js"
import { resolveProjectApiUrl } from "../resolve-api-url.js"
import { isArrayOf, isShape, isString, nullable, optional } from "@supatype/shared"
import { error, info, plain, warn } from "../ui/messages.js"
import { projectConfigIfAny } from "../local-stack-guard.js"
import { configEnvironment } from "../resolve-target.js"
import { nextSteps } from "../ui/next-steps.js"
import { isInteractive } from "../ui/interactive.js"
import { previewCostAnswer } from "../preview-cost.js"
import { isPrPreviewEnvironment, PR_PREVIEWS_FROM_GITHUB } from "../env-names.js"
import { ensureNotCancelled, p, runClackFlow } from "../ui/prompts.js"

interface LinkTokenOptions {
  token?: string
  serviceRoleKey?: string
}

/** A Cloud link's token: the flag, the exported access token, else the session `supatype login` saved. */
function cloudLinkToken(opts: LinkTokenOptions): string | undefined {
  return (
    opts.token ??
    opts.serviceRoleKey ??
    envAccessToken() ??
    loadCloudCredentials()?.accessToken
  )
}

/**
 * A self-host link's token: the flag, then `.env`'s SERVICE_ROLE_KEY, then an exported one, then the
 * key asked for, hidden, in a terminal. Never a Cloud credential: the Cloud login's access token was
 * sent to the self-host URL, which is anyone's server (local test round 4, N21).
 */
async function selfHostLinkToken(opts: LinkTokenOptions, cwd: string): Promise<string | undefined> {
  const given = opts.token ?? opts.serviceRoleKey ?? nonBlank(readEnvFile(cwd)["SERVICE_ROLE_KEY"]) ?? nonBlank(process.env["SERVICE_ROLE_KEY"])
  if (given !== undefined || !isInteractive()) return given
  const asked = await runClackFlow(async () =>
    ensureNotCancelled(await p.password({ message: "The self-host stack's SERVICE_ROLE_KEY" })),
  )
  return nonBlank(asked)
}

/** `value` trimmed, or undefined when there is nothing left. */
function nonBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

/**
 * The project the self-host server at `apiUrl` serves. It answers requests addressed to that ref
 * only, and a second folder is not called what the server's project is, so this folder's own name
 * is the fallback only for a server too old to say (`GET /project`).
 */
async function serverProjectRef(apiUrl: string, token: string, fallback: string): Promise<string> {
  try {
    const answer = await targetFetch(apiUrl, "/platform/v1", { method: "GET", path: "/project", token }, isShape({ ref: isString }))
    return answer.ref === "" ? fallback : answer.ref
  } catch {
    return fallback
  }
}

async function probeSelfHostLink(apiUrl: string, projectRef: string, token: string): Promise<void> {
  await targetFetch(apiUrl, "/platform/v1", {
    method: "GET",
    path: `/projects/${projectRef}/status`,
    token,
  })
}

/** The environments `POST /projects/:slug/environments` accepts. */
const CREATABLE_CLOUD_ENVIRONMENTS = ["staging", "preview"] as const

/** The environment the project's config names for this checkout, which wins over `envs use`. */
function configDefaultEnvironment(cwd: string): string | undefined {
  const config = projectConfigIfAny(cwd)
  return config === undefined ? undefined : configEnvironment(cwd, config)
}

/** Removes the folder's link, so another project or host can be linked, and says what it removed. */
export function registerUnlink(program: Command): void {
  program
    .command("unlink")
    .description("Remove this folder's link (.supatype/link.json and any legacy cloud.json or linked.json)")
    .action(() => {
      const { link, removed } = unlinkProject(process.cwd())
      if (removed.length === 0) {
        info("Not linked: there is no link to remove.")
        return
      }
      const was = link === null ? "the link" : `the link to the ${describeLink(link)}`
      info(`Removed ${was}: ${removed.join(", ")}`)
    })
}

export function registerEnvs(program: Command): void {
  const envs = program.command("envs").description("Manage linked deployment environments")

  envs
    .command("list")
    .description("List linked environments, with any PR previews and when they expire")
    .action(async () => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link) {
        info("Not linked. Run: supatype link")
        return
      }
      const fromConfig = configDefaultEnvironment(cwd)
      // Worked out as resolveTarget does, so the default named is the one commands use.
      const current = resolveEnvironmentName(link, fromConfig)
      plain(`\nProject: ${link.projectRef} (${link.kind})`)
      // A default that is not linked has no row to star, so the line itself says what to do.
      const notes = [
        ...(fromConfig === undefined ? [] : ["from supatype.config.ts environments"]),
        ...(link.environments[current] ? [] : [`not linked: run supatype link --env ${current}`]),
      ]
      plain(`Default: ${current}${notes.length === 0 ? "" : ` (${notes.join(", ")})`}\n`)
      const rows = await environmentRows(link)
      printRows(rows.filter((row) => !isPrPreviewEnvironment(row.name)), current)
      const previews = rows.filter((row) => isPrPreviewEnvironment(row.name))
      if (previews.length > 0) {
        plain("PR previews (made by GitHub, removed when the pull request closes)")
        printRows(previews, current)
      }
      plain()
    })

  envs
    .command("use <name>")
    .description("Set the default environment")
    .action((name: string) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link?.environments[name]) {
        error(`Environment "${name}" is not linked.`)
        process.exit(1)
      }
      link.defaultEnvironment = name
      saveProjectLink(cwd, link)
      const fromConfig = configDefaultEnvironment(cwd)
      if (fromConfig === undefined || fromConfig === name) {
        info(`Default environment set to "${name}".`)
        return
      }
      // The config's choice wins, so saying "set" alone named a default no command used (issue 58).
      warn(
        `Saved "${name}" as this checkout's default, but supatype.config.ts's environments names "${fromConfig}", ` +
          `and commands use that first. Remove environments.default there, or set it to "${name}".`,
      )
    })

  envs
    .command("create <name>")
    .description("Create a cloud environment (staging/preview). A preview is billed by the hour")
    .option("--yes", "Create a preview without asking about its cost (the notice is still printed)")
    .action(async (name: string, opts: { yes?: boolean }) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link || link.kind !== "cloud") {
        error("Cloud link required. Run: supatype link --project <slug>")
        process.exit(1)
      }
      if (!link.token || !link.cloudApiUrl) {
        error("Missing cloud credentials in link.json")
        process.exit(1)
      }
      if (isPrPreviewEnvironment(name)) {
        error(PR_PREVIEWS_FROM_GITHUB)
        process.exit(1)
      }
      // Cloud creates these two and nothing else (production exists from the start). Any other name
      // used to be sent as "staging", so `envs create qa` made staging and reported it as made.
      const bodyName = CREATABLE_CLOUD_ENVIRONMENTS.find((known) => known === name)
      if (bodyName === undefined) {
        error(
          `Supatype Cloud cannot create an environment named "${name}". ` +
            `Use one of: ${CREATABLE_CLOUD_ENVIRONMENTS.join(", ")} (production exists already).`,
        )
        process.exit(1)
      }
      const answer = bodyName === "preview" ? await previewCostAnswer(opts.yes === true) : "agreed"
      if (answer === "unattended") process.exit(1)
      if (answer === "declined") {
        info("Preview not created.")
        return
      }
      await targetFetch(link.cloudApiUrl, "/api/v1", {
        method: "POST",
        path: `/projects/${link.projectRef}/environments`,
        body: { name: bodyName },
        token: link.token,
        orgId: link.orgId,
      })
      const envsList = await targetFetch(
        link.cloudApiUrl,
        "/api/v1",
        {
          method: "GET",
          path: `/projects/${link.projectRef}/environments`,
          token: link.token,
          orgId: link.orgId,
        },
        isEnvironmentList,
      )
      const updated = createCloudLink({
        projectRef: link.projectRef,
        cloudApiUrl: link.cloudApiUrl,
        token: link.token,
        environments: envsList.map((e) => ({ name: e.name, apiUrl: e.apiUrl })),
        existing: link,
        ...(link.orgId !== undefined ? { orgId: link.orgId } : {}),
      })
      saveProjectLink(cwd, updated)
      info(`Environment "${bodyName}" created.`)
    })
}

/** A project's environments, as the link file records them. A PR preview also carries its expiry. */
const isEnvironmentList = isArrayOf(isShape({ name: isString, apiUrl: isString, expiresAt: optional(nullable(isString)) }))

interface EnvironmentRow {
  name: string
  apiUrl: string
  expiresAt?: string
}

/**
 * The rows `envs list` prints: the link's environments, plus what a Cloud link's control plane says
 * now. Cloud answers with the PR previews GitHub made since the link was written, and their expiry.
 * A control plane that cannot be reached leaves the link's own rows.
 */
async function environmentRows(link: ProjectLink): Promise<EnvironmentRow[]> {
  const rows = new Map<string, EnvironmentRow>(
    Object.entries(link.environments).map(([name, env]) => [name, { name, apiUrl: env.apiUrl }]),
  )
  if (link.kind !== "cloud" || !link.token || !link.cloudApiUrl) return [...rows.values()]
  try {
    const listed = await targetFetch(
      link.cloudApiUrl,
      "/api/v1",
      { method: "GET", path: `/projects/${link.projectRef}/environments`, token: link.token, orgId: link.orgId },
      isEnvironmentList,
    )
    for (const env of listed) {
      if (!rows.has(env.name) && !isPrPreviewEnvironment(env.name)) continue
      rows.set(env.name, { name: env.name, apiUrl: rows.get(env.name)?.apiUrl ?? env.apiUrl, ...(env.expiresAt ? { expiresAt: env.expiresAt } : {}) })
    }
  } catch {
    // The link's rows still say what is linked.
  }
  return [...rows.values()]
}

/** One line per environment, starred when it is the default, with a PR preview's expiry (its date). */
function printRows(rows: EnvironmentRow[], current: string): void {
  for (const row of rows) {
    const mark = row.name === current ? " *" : "  "
    const expiry = row.expiresAt === undefined ? "" : `  expires ${row.expiresAt.slice(0, 10)}`
    plain(`${mark} ${row.name.padEnd(14)} ${row.apiUrl}${expiry}`)
  }
}

export function registerLinkOptions(linkCmd: Command): void {
  linkCmd
    .option("--project <slug>", "Cloud project slug")
    .option("--url <url>", "Self-host or local Kong URL")
    .option("--api-url <url>", "Cloud control plane API URL (default: SUPATYPE_API_URL, then the one you logged in to)")
    .option("--token <token>", "Access token (cloud PAT or self-host SERVICE_ROLE_KEY)")
    .option("--service-role-key <key>", "Deprecated alias for --token on self-host")
    .option("--env <name>", "Environment name (default: production)", "production")
    .option("--fix-gitignore", "Add .env, .supatype/ and Supatype's other local files to .gitignore where missing")
    .option("--force", "Replace the folder's link when it is to another project or host (a folder holds one link)")
}

/** Runs a link step, turning a LinkConflictError into the refusal message and exit code 1. */
function refuseOnConflict<T>(step: () => T): T {
  try {
    return step()
  } catch (err) {
    if (!(err instanceof LinkConflictError)) throw err
    error(err.message)
    process.exit(1)
  }
}

export async function runLinkAction(opts: {
  project?: string
  url?: string
  apiUrl?: string
  token?: string
  serviceRoleKey?: string
  env?: string
  fixGitignore?: boolean
  force?: boolean
}): Promise<void> {
  const cwd = process.cwd()
  const config = loadConfig(cwd)
  const projectRef = config.project?.name ?? "project"
  const envName = opts.env ?? "production"
  let project = opts.project
  let url = opts.url

  if (isInteractive() && !project && !url) {
    await runClackFlow(async () => {
      p.intro("Link this project")
      const targetKind = ensureNotCancelled(
        await p.select<"cloud" | "self-host">({
          message: "Link target",
          options: [
            { value: "cloud", label: "Supatype Cloud", hint: "managed, closed beta: request access at supatype.com" },
            { value: "self-host", label: "Self-host", hint: "your Kong gateway URL" },
          ],
        }),
      )
      if (targetKind === "cloud") {
        project = ensureNotCancelled(
          await p.text({
            message: "Cloud project slug",
            defaultValue: projectRef,
          }),
        ).trim()
      } else {
        url = ensureNotCancelled(
          await p.text({
            message: localLinkLabel(config),
            // This project's own API: its gateway, or the native server. Not the first port `dev` tries.
            defaultValue: resolveProjectApiUrl(cwd, config),
          }),
        ).trim()
      }
      p.outro("Linking...")
    })
  }

  if (opts.fixGitignore) {
    ensureSupatypeGitignore(cwd)
  } else {
    warnIfLinkNotGitignored(cwd)
  }

  const existing = loadProjectLink(cwd)

  if (url) {
    const token = await selfHostLinkToken(opts, cwd)
    if (!token) {
      error("Authentication required: the stack's service-role key. Pass --token $SERVICE_ROLE_KEY, or set SERVICE_ROLE_KEY in .env")
      process.exit(1)
    }
    const apiUrl = trimApiUrl(url)
    const serverRef = await serverProjectRef(apiUrl, token, projectRef)
    refuseOnConflict(() => assertLinkCompatible(existing, { kind: "self-host", projectRef: serverRef }, opts.force))
    await probeSelfHostLink(apiUrl, serverRef, token)
    const link = createSelfHostLink({
      projectRef: serverRef,
      apiUrl,
      token,
      envName,
      existing,
      ...(opts.force !== undefined && { force: opts.force }),
    })
    saveProjectLink(cwd, link)
    info(`Linked to self-host environment "${envName}" at ${apiUrl}`)
    nextSteps("Next steps:", [
      "supatype push --env " + envName,
      "supatype deploy",
    ])
    return
  }

  const token = cloudLinkToken(opts)
  if (!token) {
    error("Authentication required. Run: supatype login  (or set SUPATYPE_ACCESS_TOKEN / pass --token).")
    process.exit(1)
  }

  const creds = loadCloudCredentials()
  const cloudApiUrl = pickApiUrl(opts.apiUrl, process.env["SUPATYPE_API_URL"], creds?.apiUrl)

  if (project) {
    const slug = project
    refuseOnConflict(() => assertLinkCompatible(existing, { kind: "cloud", projectRef: slug }, opts.force))
    // A forced link starts fresh, so it keeps nothing of the link it replaces, the refresh token included.
    const kept = opts.force === true ? null : existing
    const refreshToken =
      (creds !== null && trimApiUrl(creds.apiUrl) === cloudApiUrl ? creds.refreshToken : undefined) ??
      kept?.refreshToken
    const one = await targetFetch(
      cloudApiUrl,
      "/api/v1",
      { method: "GET", path: `/projects/${project}`, token },
      isShape({ slug: isString, orgId: isString, ref: optional(isString) }),
    )
    let environments: Array<{ name: string; apiUrl: string }> = [
      { name: "production", apiUrl: cloudApiUrl },
    ]
    try {
      const listed = await targetFetch(
        cloudApiUrl,
        "/api/v1",
        {
          method: "GET",
          path: `/projects/${project}/environments`,
          token,
          orgId: one.orgId,
        },
        isEnvironmentList,
      )
      if (listed.length > 0) {
        environments = listed.map((e) => ({ name: e.name, apiUrl: e.apiUrl }))
      }
    } catch {
      // environments optional on older control planes
    }
    const link = createCloudLink({
      projectRef: project,
      ...(one.ref !== undefined ? { ref: one.ref } : {}),
      cloudApiUrl,
      token,
      orgId: one.orgId,
      environments,
      existing,
      ...(opts.force !== undefined && { force: opts.force }),
      ...(refreshToken !== undefined ? { refreshToken } : {}),
    })
    saveProjectLink(cwd, link)
    info(`Linked to cloud project: ${project}`)
    nextSteps("Next steps:", [
      "supatype push --env production",
      "supatype deploy",
    ])
    return
  }

  error("Specify --project <slug> for cloud or --url <kong-url> for self-host.")
  process.exit(1)
}

export function getLinkOrExit(cwd: string): ProjectLink {
  const link = loadProjectLink(cwd)
  if (!link) {
    error("Not linked. Run: supatype link")
    process.exit(1)
  }
  return link
}
