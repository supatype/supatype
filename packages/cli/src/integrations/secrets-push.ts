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
import { isJsonObject } from "@supatype/shared"
import { errorMessage } from "../error-message.js"
import { postApplyFailed } from "../post-apply.js"
import type { DeployTarget } from "../resolve-target.js"
import { TargetApiError, targetFetch } from "../target-client.js"
import { targetRequest } from "../target-request.js"
import { info, warn } from "../ui/messages.js"
import { withSpinner } from "../ui/progress.js"
import { integrationSecretNames, setSecretValues, unsetSecretWarnings, warnUnsetSchemaSecrets, type SchemaSecretNames, type SecretEnvironment } from "./secret-env.js"

/** The answer to a push: the names whose stored value was kept because this machine had none. */
interface SecretsAnswer {
  kept: string[]
}

function isAnswer(value: unknown): value is SecretsAnswer {
  return isJsonObject(value) && Array.isArray(value["kept"])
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
  names: readonly string[],
  target: DeployTarget,
  environment: SecretEnvironment,
): Promise<boolean> {
  const secrets = setSecretValues(names, environment)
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
 * The step: send the secrets to Cloud (the integrations', the site rebuild target's, `targetNames`, and the schema's own, `schemaNames`), warn about a name with no value for a stack this machine runs,
 * and do nothing for a project with no integration definitions or a linked self-host server. True when
 * the step failed. `environment` is what `env("NAME")` resolves against: the caller's, so `.env` is
 * read once by whoever owns the push.
 */
export async function pushIntegrationSecrets(
  integrations: IntegrationMap,
  target: DeployTarget,
  environment: SecretEnvironment,
  targetNames: readonly string[] = [],
  schemaNames: SchemaSecretNames = { webhooks: [], emails: [] },
): Promise<boolean> {
  const others = [...targetNames, ...schemaNames.webhooks, ...schemaNames.emails]
  if (Object.keys(integrations).length === 0 && others.length === 0) return false
  const names = [...new Set([...integrationSecretNames(integrations), ...others])].sort()
  if (target.mode === "cloud") return sendToCloud(names, target, environment)
  if (target.mode === "local" || target.mode === "direct") {
    for (const warning of unsetSecretWarnings(integrations, environment)) warn(warning)
    for (const name of targetNames.filter((item) => !Object.hasOwn(setSecretValues([item], environment), item))) {
      warn(`${name} is not set; the site rebuild target will not be reached`)
    }
    warnUnsetSchemaSecrets(schemaNames, (name) => Object.hasOwn(setSecretValues([name], environment), name), warn)
  }
  return false
}
