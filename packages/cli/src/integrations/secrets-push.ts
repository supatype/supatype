/**
 * The integration secrets step of `supatype push` and `deploy`.
 *
 * Cloud: each `env("NAME")` a definition names is resolved from this machine's shell, then `.env`, and
 * sent to `PUT /projects/:ref/environments/:env/integrations/secrets` with the list of every name the
 * definitions use. A name this machine does not have is not sent: the control plane keeps the value it
 * stores, or refuses with `missing_secret` when it has none. A stored name no definition uses is deleted.
 *
 * A stack this machine runs (local, direct) reads the same names from `.env` through compose or native
 * dev, so there is nothing to send, only a warning for a name with no value. A linked self-host server
 * has its own `.env`, which this machine cannot see.
 *
 * A value is never printed, logged, or put in an error.
 */
import type { IntegrationMap } from "@supatype/types"
import { readDotEnvFiles } from "../env-file.js"
import { errorMessage } from "../error-message.js"
import { postApplyFailed } from "../post-apply.js"
import type { DeployTarget } from "../resolve-target.js"
import { TargetApiError, targetFetch } from "../target-client.js"
import { targetRequest } from "../target-request.js"
import { info, warn } from "../ui/messages.js"
import { withSpinner } from "../ui/progress.js"
import { integrationSecretNames, unsetSecretWarnings } from "./secret-env.js"

export interface IntegrationSecretsOptions {
  /** What `env("NAME")` resolves against. Default: the shell over `.env` and `.env.local`. */
  environment?: Readonly<Record<string, string | undefined>>
}

/** The answer to a push: the names whose stored value was kept because this machine had none. */
interface SecretsAnswer {
  kept: string[]
}

function isAnswer(value: unknown): value is SecretsAnswer {
  return typeof value === "object" && value !== null && Array.isArray((value as { kept?: unknown }).kept)
}

/** Each name `environment` has a value for, by name. Values never leave this map. */
export function resolveIntegrationSecrets(names: readonly string[], environment: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const secrets: Record<string, string> = {}
  for (const name of names) {
    const value = environment[name]
    if (value !== undefined && value !== "") secrets[name] = value
  }
  return secrets
}

/** The names a 422 `missing_secret` lists, or undefined when the error is not that. */
function missingNames(err: unknown): string[] | undefined {
  if (!(err instanceof TargetApiError) || err.status !== 422 || err.code !== "missing_secret") return undefined
  const missing = err.details?.["missing"]
  return Array.isArray(missing) ? missing.filter((name): name is string => typeof name === "string") : []
}

/** An error's text with every secret value taken out, whatever the server echoed. */
function withoutSecrets(text: string, secrets: Readonly<Record<string, string>>): string {
  return Object.values(secrets).reduce((out, value) => out.split(value).join("***"), text)
}

/** Say that the step failed, naming what is missing or why, with no value in it. True, as every step failure is. */
function failed(err: unknown, secrets: Readonly<Record<string, string>>): true {
  const missing = missingNames(err)
  if (missing !== undefined) {
    const names = missing.length > 0 ? missing.join(", ") : "a secret"
    postApplyFailed(`the integration secrets were not written: ${names} is not set here and no value is stored. Set it in the environment or .env.`)
    return true
  }
  postApplyFailed(`the integration secrets were not sent: ${withoutSecrets(errorMessage(err), secrets)}`)
  return true
}

/** Send the secrets to a Cloud target. True when the step failed (it has said so and set the exit code). */
async function sendToCloud(
  integrations: IntegrationMap,
  target: DeployTarget,
  environment: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  const names = integrationSecretNames(integrations)
  const secrets = resolveIntegrationSecrets(names, environment)
  const request = targetRequest(target, { method: "PUT", subpath: `/environments/${target.environment}/integrations/secrets`, body: { secrets, names } })
  try {
    const answer = await withSpinner("Sending integration secrets", () => targetFetch(target.apiBaseUrl, target.apiPrefix, request))
    for (const name of isAnswer(answer) ? answer.kept : []) info(`${name} is not set here, keeping the one stored`)
    return false
  } catch (err) {
    return failed(err, secrets)
  }
}

/**
 * The step: send the secrets to Cloud, warn about a name with no value for a stack this machine runs,
 * and do nothing for a project with no integration definitions or a linked self-host server. True when
 * the step failed.
 */
export async function pushIntegrationSecrets(
  cwd: string,
  integrations: IntegrationMap,
  target: DeployTarget,
  opts: IntegrationSecretsOptions = {},
): Promise<boolean> {
  if (Object.keys(integrations).length === 0) return false
  const environment = opts.environment ?? { ...readDotEnvFiles(cwd), ...process.env }
  if (target.mode === "cloud") return sendToCloud(integrations, target, environment)
  if (target.mode === "local" || target.mode === "direct") {
    for (const warning of unsetSecretWarnings(integrations, environment)) warn(warning)
  }
  return false
}
