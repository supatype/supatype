import { chownSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { createInterface } from "node:readline"
import { FUNCTIONS_WORKER_DRAIN_MS, FUNCTIONS_WORKER_STOP_GRACE_SECONDS, SERVICE_ROLE_ROUTES_FILE } from "@supatype/shared"
import { composeHostPath, composeLiteral } from "./compose-host-path.js"
export { composeHostPath } from "./compose-host-path.js"
import { ENGINE_SERVICE } from "./compose-engine-service.js"
import { requireDockerDaemon, requireDockerDaemonAsync, type DockerBrandOptions, type DockerReportOptions } from "./docker-runtime.js"
import {
  askDocker, askDockerSync, DOCKER_QUERY_TIMEOUT_MS, NO_DOCKER_LIMIT, spawnDocker, type DockerAnswer, type DockerLimit,
} from "./docker-exec.js"
import { fatalError } from "./ui/fatal.js"
import { plain, warn } from "./ui/messages.js"
import { getActiveFlowApi } from "./ui/runtime/flow-session.js"
import {
  COMPOSE_DEV_KONG_PORT,
  defaultAppStaticDir,
  postgrestSchemaEnv,
  externalDatabaseUrl,
  hooksPathFromProject,
  preferredFunctionsPathFromProject,
  realtimeEnabled,
  publicEnvServerEnv,
  serviceRoleRoutes,
  selfHostTlsEnabled,
  usesExternalDatabase,
  type SupatypeProjectConfig,
} from "./project-config.js"
import { frameAncestorsOf } from "./environment-settings.js"
import { hasStudioOverride, pinnedVersion, VERSION_PIN_LOCAL } from "./binary-cache.js"
import { assertEngineVersionSupported, engineImageVersion } from "./engine-floor.js"
import { buildKongDeclarative, WORKER_LISTEN_PORT } from "./kong-config.js"
import { keyspaceInPostgres, keyspacePasswordRequired } from "./cache-provider.js"
import {
  checkedKeyspacePasswordFile,
  KEYSPACE_PASSWORD_CONTAINER_PATH,
  KEYSPACE_PASSWORD_FILE_ENV,
} from "./keyspace-password-file.js"
import { configuredPostgresImage } from "./postgres-image.js"
import { STUDIO_DEV_PORT } from "./studio-dev-server.js"
import { readEnvFile, readEnvValue } from "./env-file.js"
import { OWN_BUCKET_S3_SETTINGS } from "./local-storage.js"
import { composeDbPublish, DB_PUBLIC_HOST_ENV, SELF_HOST_BIND } from "./db-port.js"
import { upKeepingKongCurrent, upKeepingKongCurrentAsync } from "./compose-kong.js"
import { addressPoolExhaustionHint } from "./docker-address-pool.js"
import { composeAuthProviderEnv } from "./auth-providers.js"
import { composeAuthGroupsEnv } from "./auth-groups-env.js"
import { projectIntegrationSecretNames } from "./integrations/deploy-maps.js"
import { composeIntegrationEnv } from "./integrations/secret-env.js"
import { composeSamlEnv, ensureSamlPrivateKey } from "./saml-config.js"
import { composeDbEncryptionEnv, readDbEncryption } from "./db-encryption.js"
import { mcpOauthServerEnv } from "./mcp-oauth-env.js"
import {
  BUNDLED_DB_USER,
  CONTROL_PLANE_SECRET_ENV,
  FORWARDING_SECRET_ENV,
  ensureForwardingSecret,
  ensureWorkerSecret,
  WORKER_SECRET_ENV,
  MCP_GATEWAY_KEY_ENV,
  ensureMcpDataPassword,
  ensureMcpGatewayKey,
  ENV_FILE_OVER_SHELL,
  MCP_DATA_PASSWORD_ENV,
  SQL_EDITOR_PASSWORD_ENV,
  ensureControlPlaneSecret,
  ensureDbEncryptionKey,
  ensureKeyspacePassword,
  ensureObjectStoreCredentials,
  KEYSPACE_PASSWORD_ENV,
  envFileOverridesShell,
  OBJECT_STORE_ACCESS_KEY_ENV,
  OBJECT_STORE_SECRET_KEY_ENV,
  type ObjectStoreCredentials,
} from "./local-secrets.js"
import { pinnedServerVersion } from "./server-version.js"
import { assertServerSignsWorkerCalls } from "./worker-secret-floor.js"
import { fieldMaskingTierFromProject, type FieldMaskingTier } from "./field-masking-tier.js"
import { readRecordedTier } from "./recorded-field-masking-tier.js"
import { projectHasVersionedModels } from "./model-versioning.js"
import { projectMessaging, type ProjectMessaging } from "./project-topics.js"
import {
  composeOpensKafka,
  DEFAULT_KAFKA_PORT,
  ensureKafkaTls,
  KAFKA_ADVERTISED_HOST,
  KAFKA_PORT_ENV,
  KAFKA_TLS_CONTAINER_DIR,
  kafkaTlsPaths,
} from "./kafka-tls.js"
import { POSTGREST_IMAGE } from "./postgrest-release.js"
import { postgrestHookActorEnv } from "./hook-actor.js"
import {
  IN_REPO_IMAGE_ENV,
  KONG_IMAGE,
  RELEASE_IMAGES,
  unpinnedImagesNote,
  VALKEY_IMAGE,
  type InRepoImage,
} from "./release-images.js"
import { configEmailEnabled, configMailerAutoconfirm, EMAIL_ENABLED_ENV } from "./mailer-autoconfirm.js"
import { mailerUrlPathsEnv } from "./mailer-env.js"
import { resolveSpaFallback } from "./app/framework.js"
import {
  composeAllowListLine,
  composeDisableSignupFallback,
  composeMailerPassthrough,
  composeSiteUrlFallback,
  composeSmtpPass,
} from "./compose-auth-settings.js"
import { studioRuntimeJson } from "./studio-auth-config.js"
import { realtimeServiceDefaults, serviceSwitchServerEnv } from "./platform-settings.js"
import { switchServices, type ServiceSwitches } from "./route-manifest.js"

/** `NAME: ${ENV:?...}`: compose refuses to start the stack without `env` in .env, and names it. */
function requiredLine(env: string, name: string = env): string {
  return `${name}: \${${env}:?${env} is missing from .env}`
}

/**
 * The control plane secret as the server and the control plane receive it, and nobody else.
 *
 * Required rather than defaulted: a control plane without it answers nobody, so compose should
 * refuse to start the stack and say which variable is missing.
 */
const CONTROL_PLANE_SECRET_REQUIRED = requiredLine(CONTROL_PLANE_SECRET_ENV)

/** The worker secret, required the same way: the server signs with it and the worker checks. */
const WORKER_SECRET_REQUIRED = requiredLine(WORKER_SECRET_ENV)

/**
 * The forwarding secret (D14 option 2b), required like the control plane secret: writeSelfHostCompose
 * generates it first. The server believes a forwarded end-user address only on a request carrying it,
 * Kong adds it to requests to the server, and the functions worker adds it to its calls to the stack.
 * `name` is what the receiving service calls it: the server reads it under its own setting name.
 */
function forwardingSecretRequired(name: string = FORWARDING_SECRET_ENV): string {
  return requiredLine(FORWARDING_SECRET_ENV, name)
}

/**
 * The MCP gateway key as the server and the `mcp` service receive it: required, like the forwarding
 * secret, since writeSelfHostCompose generates it first. The server admits an MCP token only on a call
 * the MCP proved with it (Decision-MCP-Token-Passthrough-2026-11-28).
 */
const MCP_GATEWAY_KEY_REQUIRED = requiredLine(MCP_GATEWAY_KEY_ENV)

/**
 * The keyspace password as the db, the server and Kong receive it, when the keyspace requires one
 * (`keyspacePasswordRequired`). Required rather than defaulted, like the control plane secret:
 * writeSelfHostCompose generates it first, and a stack started without it would refuse the server.
 */
const KEYSPACE_PASSWORD_REQUIRED = requiredLine(KEYSPACE_PASSWORD_ENV)

/**
 * The keyspace password line for a service that talks RESP to the keyspace, or nothing when it
 * requires none. Kong is one with TLS on: its ACME plugin keeps certificates there, and kong.yml
 * names this variable through Kong's env vault rather than holding the value. With the password in
 * a file (`passwordFile`, R2-S16), the line names the file where {@link keyspacePasswordMount}
 * puts it; writeSelfHostCompose refuses that beside TLS, since Kong's env vault cannot read a file.
 */
function keyspacePasswordEnv(config: SupatypeProjectConfig, passwordFile: string | undefined): string {
  if (!keyspacePasswordRequired(config)) return ""
  if (passwordFile === undefined) return `      ${KEYSPACE_PASSWORD_REQUIRED}\n`
  return `      ${KEYSPACE_PASSWORD_FILE_ENV}: ${KEYSPACE_PASSWORD_CONTAINER_PATH}\n`
}

/** The read-only mount of the project's keyspace password file, for a service the line above names it to. */
function keyspacePasswordMount(config: SupatypeProjectConfig, passwordFile: string | undefined): string {
  if (!keyspacePasswordRequired(config) || passwordFile === undefined) return ""
  return `${bindMount(passwordFile, KEYSPACE_PASSWORD_CONTAINER_PATH, true)}\n`
}

/**
 * The server's keyspace lines. Besides the environment compose gives it, the server reads the
 * project's .env and .env.local, and refuses to start when it finds the password beside the file,
 * so with a file the password is set blank here, which no dotenv file overrides.
 *
 * Beside a Valkey sidecar both are set blank for the same reason: `init` still writes the password
 * to `.env`, the server loads it, and it would send AUTH as `supatype` to a Valkey that has no
 * password (WRONGPASS on every cache call).
 */
function keyspaceServerEnv(config: SupatypeProjectConfig, passwordFile: string | undefined): string {
  if (!keyspaceInPostgres(config)) return `      ${KEYSPACE_PASSWORD_ENV}: ""\n      ${KEYSPACE_PASSWORD_FILE_ENV}: ""\n`
  const lines = keyspacePasswordEnv(config, passwordFile)
  return lines !== "" && passwordFile !== undefined ? `${lines}      ${KEYSPACE_PASSWORD_ENV}: ""\n` : lines
}

/** Env keys written when `versions` pins exist in supatype.config.ts. */
export const COMPOSE_PINNED_IMAGE_ENV_KEYS = [
  "SUPATYPE_ENGINE_IMAGE",
  "SUPATYPE_SERVER_IMAGE",
  "SUPATYPE_POSTGRES_IMAGE",
] as const

/** Kong's host port as compose interpolates it: `SUPATYPE_KONG_PORT`, else the default `dev` tries first. */
const KONG_HOST_PORT = `\${SUPATYPE_KONG_PORT:-${COMPOSE_DEV_KONG_PORT}}`

/** Pinned by digest, because the registry this replaced proved a tag can be taken away. */
const SEAWEEDFS_IMAGE =
  "chrislusf/seaweedfs:4.46@sha256:08d516132314207d10c8e37cbffc1f32b147d870169688734cc61c6231625b62"

/**
 * The prefix Kong's ACME plugin stores its certificates under.
 *
 * Not a guess and not configurable: the plugin prefixes every key it writes
 * with this and enforces it in its own `reserved_words.lua`, so it is the one
 * durable thing in a keyspace that is otherwise a cache. Verified on a live
 * instance: both ACME keys survived `kill -9` with only this prefix named
 * durable, and a response-cache key beside them did not.
 */
const ACME_KEY_PREFIX = "kong_acme:"

/**
 * Anonymous sign-in from `.env`, off unless it turns it on (docs/auth/anonymous.mdx). Written only
 * when the config does not set `auth.anonymous.enabled`: then the auth settings carry the key, with
 * the config's value as its default, and a second line would be a duplicate key in the service.
 */
const ANONYMOUS_SIGN_IN_FROM_ENV =
  "      # Anonymous sign-in, off unless .env turns it on (docs/auth/anonymous.mdx).\n" +
  "      SUPATYPE_EXTERNAL_ANONYMOUS_USERS_ENABLED: ${SUPATYPE_EXTERNAL_ANONYMOUS_USERS_ENABLED:-false}\n"

/**
 * The project's object store login as compose reads it from `.env` (issue 71: every stack used to
 * share one pair, written into this file). Required, not defaulted: writeSelfHostCompose generates
 * it before the file is written.
 */
const OBJECT_STORE_ACCESS_KEY = `\${${OBJECT_STORE_ACCESS_KEY_ENV}:?${OBJECT_STORE_ACCESS_KEY_ENV} is missing from .env}`
const OBJECT_STORE_SECRET_KEY = `\${${OBJECT_STORE_SECRET_KEY_ENV}:?${OBJECT_STORE_SECRET_KEY_ENV} is missing from .env}`

/**
 * Whether the stack keeps files in the project's own S3 bucket rather than a SeaweedFS of its own:
 * production storage is "s3" (`storage.production`, init's "Production storage?" answer). Never the
 * Docker dev stack, which this generator also writes and which follows the dev setting (0.9.2).
 */
function keepsFilesInOwnBucket(config: SupatypeProjectConfig, devLocal: boolean): boolean {
  return !devLocal && config.storage?.production === "s3"
}

/** The project's S3 settings compose hands the storage service from `.env`, blank when unset. */
const OPTIONAL_OWN_BUCKET_SETTINGS = OWN_BUCKET_S3_SETTINGS.filter((name) => name !== "S3_BUCKET")

/**
 * The storage service's S3 settings: the stack's SeaweedFS, every one passed so the service needs
 * no defaults, or the project's own bucket in single-bucket mode, which only S3_BUCKET is required for.
 */
function storageS3Env(ownBucket: boolean): string {
  if (!ownBucket) {
    return `      S3_ENDPOINT: http://seaweedfs:8333
      S3_REGION: us-east-1
      S3_ACCESS_KEY: ${OBJECT_STORE_ACCESS_KEY}
      S3_SECRET_KEY: ${OBJECT_STORE_SECRET_KEY}
      S3_FORCE_PATH_STYLE: "true"
`
  }
  return `      # storage.production is "s3": every bucket is a key prefix in the project's own S3 bucket, and
      # the stack runs no SeaweedFS. A blank setting is read as unset (see the storage docs).
      S3_BUCKET: "\${S3_BUCKET:?S3_BUCKET is missing from .env, and storage.production is s3 in supatype.config.ts}"
${OPTIONAL_OWN_BUCKET_SETTINGS.map((name) => `      ${name}: "\${${name}:-}"`).join("\n")}
`
}

/**
 * The compose volume key Postgres keeps its data in. Docker names the volume
 * `<compose project>_<key>`, and `supatype dev --reset-db` removes it by that name, so the key is
 * declared once rather than spelled out in the file and again in the code that deletes it.
 */
export const DB_VOLUME_KEY = "db-data"

/**
 * Bring the whole stack up, detached. `--remove-orphans` takes away the container of a service the
 * compose file no longer has, as the valkey one is after `cache.provider` moves to pg_keyspace: it
 * was left running beside the stack that replaced it (S-36). Its volume is data and is kept.
 */
export const COMPOSE_UP_DETACHED: readonly string[] = ["up", "-d", "--remove-orphans"]

type DockerPinComponent = "engine" | "server"

/**
 * Map a config version pin to a Docker Hub image reference. Postgres is not here: its image and
 * its keyspace capability are one decision, made by `postgresImageFor`.
 */
export function dockerImageRef(component: DockerPinComponent, version: string): string {
  const trimmed = version.trim()
  const tag = trimmed.startsWith("v") ? trimmed : `v${trimmed}`
  return component === "engine" ? `supatype/schema-engine:${tag}` : `supatype/server:${tag}`
}

/**
 * When the user pins `versions` in config, sync matching SUPATYPE_*_IMAGE vars for Compose.
 * Unpinned components are omitted so compose falls back to its defaults: the images this CLI
 * release was tested with (`RELEASE_IMAGES`).
 *
 * `database.image` is written whether or not `versions.postgres` is pinned. It used to reach
 * compose only through the pin, so without one compose ran `supatype/postgres:latest` while the
 * masking tier was chosen from the configured image, and the two disagreed (A3-N1).
 */
export function composeDockerImageEnv(config: SupatypeProjectConfig): Record<string, string> {
  const env: Record<string, string> = {}
  const postgres = configuredPostgresImage(config).ref
  if (postgres) env.SUPATYPE_POSTGRES_IMAGE = postgres
  const versions = config.versions
  if (!versions) return env

  if (versions.engine && versions.engine !== VERSION_PIN_LOCAL) {
    env.SUPATYPE_ENGINE_IMAGE = dockerImageRef("engine", versions.engine)
  }
  if (versions.server && versions.server !== VERSION_PIN_LOCAL) {
    env.SUPATYPE_SERVER_IMAGE = dockerImageRef("server", versions.server)
  }
  return env
}

/**
 * True when a Docker image tag is a semver/latest ref we expect `docker pull` to resolve. Any other
 * tag may name an image built on this machine, which `update` keeps when no registry has it.
 */
export function isRegistryPullableImageRef(ref: string): boolean {
  const trimmed = ref.trim()
  if (!trimmed) return true
  const tag = trimmed.includes(":") ? trimmed.slice(trimmed.lastIndexOf(":") + 1) : "latest"
  if (tag === "latest") return true
  if (/^v?\d+\.\d+/.test(tag)) return true
  if (/^\d+-latest$/.test(tag)) return true
  // `<pg-major>-<version>`, e.g. `17-20.0.0`.
  if (/^\d+-\d+\.\d+\.\d+$/.test(tag)) return true
  return false
}

/**
 * Say, before a stack starts, which in-repo images run from `:latest` because this CLI is not a
 * release ({@link unpinnedImagesNote}). Read as compose reads them: the shell over `.env`.
 */
export function noteUnpinnedImages(cwd: string): void {
  const note = unpinnedImagesNote({ ...readEnvFile(cwd), ...process.env })
  if (note !== undefined) console.log(`[supatype] ${note}`)
}

/**
 * Whether this project's database is published to the host, and so needs a `DATABASE_URL` that
 * points at it.
 *
 * One function because the two halves came apart once. Publishing was made unconditional for a
 * local stack, because seeding is a host process and a database nothing on the host can reach is
 * a database no seed can use. The code that writes `DATABASE_URL` to match kept an older
 * condition, `overrides.engine`, so a project without a local engine build got a database
 * published on 54329 and a `DATABASE_URL` still pointing at 5432. `supatype seed` then timed out
 * and advised checking that the stack was running, which it was.
 *
 * The exception is an external database. There is no `db` container to publish, and that URL
 * belongs to the operator: writing it once clobbered a real external Postgres.
 */
export function publishesDbToHost(config: SupatypeProjectConfig): boolean {
  return !usesExternalDatabase(config)
}

/** The `db` service's `ports:` block, from the definition host-side commands read the port from. */
function composeDbPortsBlock(devLocal: boolean, kafka: boolean): string {
  const { envKey, defaultPort, bindAddress } = composeDbPublish(devLocal)
  return `    ports:
      - "${bindAddress}\${${envKey}:-${defaultPort}}:5432"
${kafka ? kafkaPortLine() : ""}`
}

/** The Kafka port as compose interpolates it: one value for both sides (see {@link kafkaPortLine}). */
const KAFKA_PORT = `\${${KAFKA_PORT_ENV}:-${DEFAULT_KAFKA_PORT}}`

/**
 * The Kafka listener's port mapping. On 127.0.0.1 in dev and self-host alike, and not behind
 * SUPATYPE_PUBLISH_ADDRESS: the port is for clients on this machine only.
 *
 * The same number on both sides, because the listener tells clients to reconnect to
 * `localhost:<its own port>`, so a host port that differed from it would be one clients reach once
 * and are then sent away from. Overridable for a second project, or a Kafka already on 9092.
 */
function kafkaPortLine(): string {
  return `      - "127.0.0.1:${KAFKA_PORT}:${KAFKA_PORT}"
`
}

/**
 * The db service's environment for the Kafka listener: the image's entrypoint turns it on from
 * these, with the certificate pair {@link kafkaTlsMounts} puts in the container.
 */
function kafkaDbEnv(): string {
  return `      # The schema declares a Topic, so pg_topics' Kafka listener is on: TLS only, SASL PLAIN as a
      # Postgres role and its password. The CLI's local CA in .supatype/kafka signed the certificate.
      SUPATYPE_TOPICS_PORT: "${KAFKA_PORT}"
      SUPATYPE_TOPICS_ADVERTISED_HOST: ${KAFKA_ADVERTISED_HOST}
      SUPATYPE_TOPICS_TLS_CERT_FILE: ${KAFKA_TLS_CONTAINER_DIR}/server.crt
      SUPATYPE_TOPICS_TLS_KEY_FILE: ${KAFKA_TLS_CONTAINER_DIR}/server.key
`
}

/** The listener's certificate and key, read-only. Never the CA's key, which stays on the host. */
function kafkaTlsMounts(cwd: string): string {
  const paths = kafkaTlsPaths(cwd)
  return `${bindMount(paths.serverCert, `${KAFKA_TLS_CONTAINER_DIR}/server.crt`, true)}
${bindMount(paths.serverKey, `${KAFKA_TLS_CONTAINER_DIR}/server.key`, true)}
`
}

/**
 * The engine image a compose push runs. An image named explicitly wins: `SUPATYPE_ENGINE_IMAGE` in
 * the environment (as CI and a local engine build set it) or in the project's `.env` (the documented
 * way to run a local build; the CLI writes it there only from a version pin). Otherwise the pinned
 * version, or the engine this CLI release was tested with. This used to set the variable over
 * whatever was named, so every push ran the latest published engine whatever image a caller asked
 * for; and unpinned, it asked the CDN for the latest engine, which moved under an unchanged CLI.
 */
export async function schemaEngineImageForPush(
  config: SupatypeProjectConfig,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const named = env["SUPATYPE_ENGINE_IMAGE"]?.trim() || readEnvFile(cwd)["SUPATYPE_ENGINE_IMAGE"]?.trim()
  if (named) return supportedEngineImage(named, "SUPATYPE_ENGINE_IMAGE")
  const pinned = pinnedVersion("engine", config)
  if (pinned === VERSION_PIN_LOCAL) return undefined
  if (pinned) return supportedEngineImage(dockerImageRef("engine", pinned), "versions.engine in supatype.config.ts")
  return supportedEngineImage(RELEASE_IMAGES.engine, "the engine image this CLI build pins")
}

/** `image`, once its tag is known not to name an engine older than this CLI needs (engine-floor.ts). */
function supportedEngineImage(image: string, from: string): string {
  assertEngineVersionSupported(engineImageVersion(image), from, "image")
  return image
}

/**
 * SeaweedFS reads its identities from a file, so the stack's credentials are a generated artifact
 * beside the compose file rather than two env vars inside it.
 *
 * There is deliberately no `anonymous` identity. Declaring one with `Read` would make every bucket
 * world-readable and the per-bucket policy decorative, which is the opposite of what
 * `applyPublicPolicy` is for: a bucket is public because its policy says so.
 */
export function renderSeaweedIdentities(credentials: ObjectStoreCredentials): string {
  const identities = {
    identities: [
      {
        name: "supatype",
        credentials: [{ accessKey: credentials.accessKey, secretKey: credentials.secretKey }],
        actions: ["Admin", "Read", "List", "Tagging", "Write"],
      },
    ],
  }
  return `${JSON.stringify(identities, null, 2)}\n`
}

export interface SelfHostComposePaths {
  dir: string
  composePath: string
  kongPath: string
  nginxPath: string
  /** SeaweedFS identities, rendered beside the compose file the server reads them through. */
  s3ConfigPath: string
}

export function selfHostComposePaths(cwd: string): SelfHostComposePaths {
  const dir = resolve(cwd, ".supatype", "self-host")
  return {
    dir,
    composePath: join(dir, "docker-compose.yml"),
    kongPath: join(dir, "kong.yml"),
    nginxPath: join(dir, "nginx.conf"),
    s3ConfigPath: join(dir, "s3.json"),
  }
}

/** The project folder a compose file {@link selfHostComposePaths} names lives in. */
export function projectRootOfComposePath(composePath: string): string {
  return dirname(dirname(dirname(composePath)))
}

export function appUpstreamForCompose(config: SupatypeProjectConfig): string | undefined {
  if (config.app.mode !== "proxy") return undefined
  const upstream = config.app.upstream?.trim()
  return upstream && upstream.length > 0 ? upstream : undefined
}

/**
 * The directory the app's static files are served from and deployed to: `app.static_dir`, else
 * {@link defaultAppStaticDir}. The server and the control plane had a fallback each, ./public and
 * ./dist, so a deploy could write where the server did not serve.
 */
export function appStaticDir(config: SupatypeProjectConfig): string {
  const dir = config.app.static_dir?.trim()
  return dir ? dir : defaultAppStaticDir(Boolean(config.app.vite_dev_url?.trim()))
}

/** A host path as a quoted compose value. */
function composePathValue(path: string): string {
  return JSON.stringify(composeLiteral(path))
}

/** One bind mount in compose's long syntax, where no colon in a host path can be misread. */
function bindMount(source: string, target: string, readOnly: boolean): string {
  return [
    "      - type: bind",
    `        source: ${composePathValue(composeHostPath(source))}`,
    `        target: ${composeLiteral(target)}`,
    ...(readOnly ? ["        read_only: true"] : []),
  ].join("\n")
}

/**
 * The server's writable bind for the functions directory, or undefined when that directory is the
 * project root. The auth server's admin env routes write `.env.local` and `.env.<name>.local` there.
 */
function functionsMount(root: string, functionsHostDir: string): string | undefined {
  const rel = relative(root, functionsHostDir)
  if (rel === "") return undefined
  return bindMount(functionsHostDir, `/project/${rel.split(sep).join("/")}`, false)
}

/** The bind mounts the generated stack uses, each naming its host path absolutely. */
function projectMounts(cwd: string, functionsHostDir: string) {
  const root = resolve(cwd)
  const paths = selfHostComposePaths(cwd)
  return {
    projectReadOnly: bindMount(root, "/project", true),
    projectWritable: bindMount(root, "/project", false),
    engineProject: bindMount(root, ENGINE_SERVICE.projectDir, false),
    projectState: bindMount(join(root, ".supatype"), "/project/.supatype", false),
    // Undefined when the functions are the project root itself: a writable bind there would make the
    // whole project writable, which the read-only mount exists to prevent.
    functionsDir: functionsMount(root, functionsHostDir),
    kong: bindMount(paths.kongPath, "/etc/kong/kong.yml", true),
    seaweed: bindMount(paths.s3ConfigPath, "/etc/seaweedfs/s3.json", true),
  }
}

/**
 * Where a directory of the project appears inside the stack, which mounts the project at /project.
 * A directory outside the project is not in any container, so it is refused here rather than
 * rendered as a path every service would answer 404 for.
 */
function containerProjectPath(cwd: string, hostPath: string, setting: string): string {
  const root = resolve(cwd)
  const rel = relative(root, hostPath)
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(
      `${setting} points at ${hostPath}, which is outside the project directory ${root}. ` +
        "The self-host stack mounts only the project directory, at /project, so no service could read it. " +
        "Move it inside the project.",
    )
  }
  return rel === "" ? "/project" : composeLiteral(`/project/${rel.split(sep).join("/")}`)
}

/**
 * PostgREST's pre-request lines, which mark each API write's transaction with its caller so
 * after-hooks fed from the change log can tell it from a write made in SQL. Empty for a server
 * older than the one whose migrations create the function (hook-actor.ts).
 */
function hookActorLines(config: SupatypeProjectConfig): string {
  const env = postgrestHookActorEnv(config)
  if (!("PGRST_DB_PRE_REQUEST" in env)) return ""
  return (
    "      # Marks each API write's transaction with its caller, for after-hooks fed from the change log.\n" +
    `      PGRST_DB_PRE_REQUEST: ${env.PGRST_DB_PRE_REQUEST}\n`
  )
}

/**
 * The DSN every service uses for the schema-owning role.
 *
 * One expression instead of six identical constructions of `@db:5432`. With an external database it
 * becomes `${DATABASE_URL:?…}`: the URL is the operator's, so there is nothing for the generator to
 * build: and interpolating the value into the compose file would write a password into a generated
 * file. Compose resolves the variable from `.env` at up-time, the same place the config's
 * `process.env.DATABASE_URL` read it from.
 */
function ownerDatabaseUrl(config: SupatypeProjectConfig, scheme = "postgresql"): string {
  if (usesExternalDatabase(config)) {
    return "${DATABASE_URL:?DATABASE_URL is missing from .env, required by database.external}"
  }
  return (
    `${scheme}://\${POSTGRES_USER:-supatype_admin}:` +
    "\${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is missing from .env}" +
    "@db:5432/\${POSTGRES_DB:-supatype}"
  )
}

/**
 * The database as the operator's machine reaches it, with no password: what Studio's connection
 * strings are built from (the server's `SUPATYPE_DB_PUBLIC_URL`).
 *
 * Studio used to derive the string from the API URL, which named the gateway's port, the
 * `postgres` login and the `postgres` database whatever the stack really ran. The port here is the
 * same `${envKey:-default}` expression the `db` service's `ports:` block binds, so the two cannot
 * name different ports. A dev stack binds loopback only; a self-host stack binds loopback unless
 * `SUPATYPE_PUBLISH_ADDRESS` exposes it, and its host is the configured domain unless `.env` names
 * another, which is where an operator who exposes it reaches it. An external database is the
 * operator's URL as given, and the server drops its password.
 */
function dbPublicUrlForCompose(config: SupatypeProjectConfig, devLocal: boolean): string {
  if (usesExternalDatabase(config)) return ownerDatabaseUrl(config)
  const { envKey, defaultPort } = composeDbPublish(devLocal)
  const domain = config.server.domain?.trim() || "127.0.0.1"
  const host = devLocal ? "127.0.0.1" : `\${${DB_PUBLIC_HOST_ENV}:-${domain}}`
  return (
    `postgresql://\${POSTGRES_USER:-supatype_admin}@${host}:\${${envKey}:-${defaultPort}}` +
    "/${POSTGRES_DB:-supatype}"
  )
}

/**
 * The server's database connection details for Studio: where the database is reached from the
 * host, a pooler when the operator declares one, and the password the credentials routes reveal.
 *
 * The password was missing, so in a docker dev stack Studio's "View Password" answered the
 * server's fallback, `postgres`, rather than the password the stack was created with. An external
 * database's password lives in its URL and is not passed separately.
 */
function serverDbConnectEnv(config: SupatypeProjectConfig, devLocal: boolean): string {
  const lines = [
    `      SUPATYPE_DB_PUBLIC_URL: "${dbPublicUrlForCompose(config, devLocal)}"`,
    "      SUPATYPE_DB_POOLER_URL: ${SUPATYPE_DB_POOLER_URL:-}",
    "      SUPATYPE_ALLOW_SECRET_READBACK: ${SUPATYPE_ALLOW_SECRET_READBACK:-false}",
  ]
  if (!usesExternalDatabase(config)) {
    lines.push("      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is missing from .env}")
  }
  return lines.join("\n")
}

/**
 * Where the server finds this stack's Kafka listener, for Studio's Connect page: the address and CA
 * file as the host machine has them. Written only when the file opens the port, with the same port
 * expression the `db` service publishes, so the two cannot name different ports.
 */
function serverKafkaEnv(cwd: string): string {
  return `
      SUPATYPE_KAFKA_BOOTSTRAP: "${KAFKA_ADVERTISED_HOST}:${KAFKA_PORT}"
      SUPATYPE_KAFKA_CA_FILE: ${composePathValue(kafkaTlsPaths(cwd).caCert)}`
}

/**
 * PostgREST's DSN, which connects as `authenticator` rather than the owner.
 *
 * For an external database the host, port, database and query string are taken from the operator's
 * URL and only the password stays a variable. The alternative, a second full URL in `.env`, is one
 * more thing to keep in step with the first, and two URLs that disagree about *which database* is a
 * split-brain nobody notices until the API is serving one and migrations are landing in the other.
 * A hostname is not the secret here; the password is, and it stays out of the generated file.
 */
function postgrestDatabaseUrl(config: SupatypeProjectConfig): string {
  return roleDatabaseUrl(config, "authenticator", "AUTHENTICATOR_PASSWORD")
}

/**
 * The Studio SQL editor's DSN, which connects as `supatype_sql_editor`, a role that is not a
 * superuser. Built the same way as {@link postgrestDatabaseUrl}, for the same reasons.
 */
function sqlEditorDatabaseUrl(config: SupatypeProjectConfig): string {
  return roleDatabaseUrl(config, "supatype_sql_editor", SQL_EDITOR_PASSWORD_ENV)
}

/**
 * The app MCP data pool's DSN, which connects as `supatype_mcp_data`, not as `authenticator`: that
 * login can become `authenticated` and nothing else, where `authenticator` is also a member of
 * `service_role`, which project SQL run through the pool could switch to.
 */
function mcpDataDatabaseUrl(config: SupatypeProjectConfig): string {
  // Optional (`:-`), not required: a `.env` that predates the login must not stop compose from
  // rendering. The CLI writes one on every command; an empty value leaves the data pool off (the
  // server reads a URL with no password as no login) and the path answers 503 tx_path_unavailable.
  return roleDatabaseUrl(config, "supatype_mcp_data", MCP_DATA_PASSWORD_ENV, "-")
}

/** A DSN for `role`, with its password left as the required `.env` variable `passwordVar`. */
function roleDatabaseUrl(
  config: SupatypeProjectConfig,
  role: string,
  passwordVar: string,
  operator: "?" | "-" = "?",
): string {
  const password = operator === "-" ? `\${${passwordVar}:-}` : `\${${passwordVar}:?${passwordVar} is missing from .env}`
  const externalUrl = externalDatabaseUrl(config)
  if (externalUrl === undefined) {
    return `postgresql://${role}:${password}@db:5432/\${POSTGRES_DB:-supatype}`
  }

  const parsed = new URL(externalUrl)
  const port = parsed.port ? `:${parsed.port}` : ""
  return `postgresql://${role}:${password}@${parsed.hostname}${port}${parsed.pathname}${parsed.search}`
}

/**
 * Host Vite dev server as seen from Kong inside Docker Compose.
 *
 * Derived from STUDIO_DEV_PORT rather than repeating the number, because the two are one decision.
 * Held separately they drift, and the drift is invisible: Vite binds the new port, Kong keeps
 * proxying to the old one, and `/studio/` serves whatever else happens to be listening there. On
 * the machine this was found, that was an unrelated Next.js app, and every Studio view failed with
 * a missing sign-in form rather than anything naming a port.
 */
export const COMPOSE_STUDIO_HOST_URL = `http://host.docker.internal:${STUDIO_DEV_PORT}`

/**
 * Compose's reference to an in-repo image: the variable that names it (IN_REPO_IMAGE_ENV, which the
 * `:latest` note reads too) when set, else this CLI's own.
 */
function inRepoImage(name: InRepoImage): string {
  return `\${${IN_REPO_IMAGE_ENV[name]}:-${RELEASE_IMAGES[name]}}`
}

/** Studio container: this release's Studio image unless SUPATYPE_STUDIO_IMAGE is set in .env. */
function studioServiceBlock(): string {
  return `    image: ${inRepoImage("studio")}`
}

/**
 * The worker setting that has a failed function tell its caller why: only for the stack `supatype
 * dev` runs. The deployed stack leaves it out, and the worker then keeps the text to its log.
 */
function functionsErrorDetailsEnv(devLocal: boolean): string {
  return devLocal ? `      SUPATYPE_FUNCTIONS_ERROR_DETAILS: "true"\n` : ""
}

/** Host dev app (Astro/Vite on the machine) as seen from inside compose services. */
function proxyUpstreamForCompose(upstream: string, devLocal: boolean): string {
  const trimmed = upstream.trim()
  if (!devLocal) return trimmed
  try {
    const url = new URL(trimmed)
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      url.hostname = "host.docker.internal"
      return url.toString()
    }
  } catch {
    // keep literal upstream when not a URL
  }
  return trimmed
}

/** Environment entries as lines of a service's `environment:` block. */
function composeEnvLines(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([name, value]) => `      ${name}: ${value}`)
    .join("\n")
}

/**
 * The server's SUPATYPE_CORS_ALLOW_ORIGINS: `api.corsOrigins` first, then what `.env` adds. A
 * trailing comma when `.env` adds nothing is harmless; the server drops empty entries.
 */
function corsOriginsEnv(config: SupatypeProjectConfig): string {
  const configured = (config.api?.corsOrigins ?? []).map((o) => o.trim()).filter((o) => o !== "")
  const fromEnv = "${SUPATYPE_CORS_ALLOW_ORIGINS:-}"
  return configured.length > 0 ? `${configured.join(",")},${fromEnv}` : fromEnv
}

/** The server's SUPATYPE_SITE_FRAME_ANCESTORS: `site.frameAncestors` first, then what `.env` adds. */
function frameAncestorsEnv(config: SupatypeProjectConfig): string {
  const configured = frameAncestorsOf(config) ?? []
  return [...configured, "${SUPATYPE_SITE_FRAME_ANCESTORS:-}"].join(",")
}

/**
 * The server's `SUPATYPE_PUBLIC_ENV` line, ending in a newline, for `server.public_env: false`;
 * empty otherwise, leaving the server's default.
 */
function publicEnvForCompose(config: SupatypeProjectConfig): string {
  const value = publicEnvServerEnv(config)["SUPATYPE_PUBLIC_ENV"]
  if (value === undefined) return ""
  return `      # server.public_env: no /supatype-env.json or /supatype-env.js.\n      SUPATYPE_PUBLIC_ENV: "${value}"\n`
}

/**
 * The server's `SUPATYPE_STORAGE_DISABLED` and `SUPATYPE_GRAPHQL_DISABLED` lines, each ending in a
 * newline, for a service `services` switches off; empty otherwise, leaving the server's default.
 */
function serviceSwitchesForCompose(config: SupatypeProjectConfig): string {
  return Object.entries(serviceSwitchServerEnv(config))
    .map(([name, value]) => `      # services in supatype.config.ts switches this service off.\n      ${name}: "${value}"\n`)
    .join("")
}

/** The port the MCP service listens on inside its container, and where Kong sends MCP traffic. */
export const MCP_LISTEN_PORT = 8090

/** What {@link mcpServiceBlock} needs from the surrounding generator. */
interface McpServiceInputs {
  projectRef: string
  publicApiUrl: string
  /** The `server` service's `image:` expression, so the two services can never run different builds. */
  serverImage: string
}

/**
 * The `mcp` service: the project MCP server, a second binary (`supatype-mcp`) in the same image as
 * `server`. It serves one project, so it is told which. It holds no project secret and no database
 * connection, only the MCP gateway key it proves its calls with: the server checks every token and
 * Studio role for it (`/studio/auth/verify`), lists
 * the models (`/studio/models`), and runs every tool call as the caller through its Studio proxy.
 * The public URL gives the MCP its own address (`<url>/mcp`) and the sign-in server's
 * (`<url>/auth/v1`), which it checks each token against. Always generated, and Kong routes `/mcp`
 * and the protected-resource documents to it.
 */
function mcpServiceBlock(i: McpServiceInputs): string {
  return `  mcp:
    image: ${i.serverImage}
${SERVICE_DEFAULTS}
    entrypoint: ["supatype-mcp"]
    expose:
      - "${MCP_LISTEN_PORT}"
    environment:
      SUPATYPE_MCP_PROJECT_REF: ${JSON.stringify(i.projectRef)}
      SUPATYPE_MCP_PUBLIC_URL: ${i.publicApiUrl}
      SUPATYPE_MCP_LISTEN: ":${MCP_LISTEN_PORT}"
      SUPATYPE_MCP_GATEWAY_URL: http://server:9999
      # Every call to the server is proved with this; the server refuses an MCP token without it.
      ${MCP_GATEWAY_KEY_REQUIRED}
    depends_on:
      server:
        condition: service_started

`
}

function serverAppEnvForCompose(config: SupatypeProjectConfig, devLocal: boolean, cwd: string): string {
  const mode = config.app.mode ?? "none"
  const lines = [`      SUPATYPE_APP_MODE: ${mode}`]
  if (mode === "static") {
    const dir = appStaticDir(config)
    lines.push(`      SUPATYPE_APP_STATIC_DIR: /project/${composeLiteral(dir.replace(/^\.\//, ""))}`)
    // Always the resolved value (`build.spa`, else the framework's default), the one `supatype deploy` sends to
    // Cloud, so the gateway and Cloud agree. The second line lets Studio say the config set it.
    lines.push(`      SUPATYPE_APP_SPA_FALLBACK: "${resolveSpaFallback(config.build, cwd)}"`)
    if (config.build?.spa !== undefined) lines.push('      SUPATYPE_APP_SPA_FALLBACK_FROM_CONFIG: "true"')
  } else if (mode === "proxy" && config.app.upstream?.trim()) {
    lines.push(`      SUPATYPE_APP_UPSTREAM: ${proxyUpstreamForCompose(config.app.upstream, devLocal)}`)
  }
  if (config.app.vite_dev_url?.trim()) {
    lines.push(
      `      SUPATYPE_VITE_DEV_URL: ${proxyUpstreamForCompose(config.app.vite_dev_url, devLocal)}`,
    )
  }
  return lines.join("\n")
}

export interface SelfHostComposeOptions {
  /** `supatype dev` with provider docker: internal-only db/server; Kong on host SUPATYPE_KONG_PORT. */
  devLocal?: boolean
  /**
   * Whether functions were given a direct database URL that names the stack's `db`
   * (`SUPATYPE_FUNCTIONS_DB_URL`), so the worker needs to reach Postgres. Read from `.env` by
   * `writeSelfHostCompose`; see `functionsNetworks`.
   */
  functionsDatabase?: boolean
  /**
   * Which mechanism enforces per-column rules, when the caller knows.
   *
   * Only the call sites that have loaded the schema can say, see `field-masking-tier.ts`. Left
   * unset, the exposed schema list is today's, which is correct for every project without field
   * rules and for every project on `supatype/postgres`.
   */
  fieldMaskingTier?: FieldMaskingTier
  /**
   * Whether any model declares `versions`, which puts the generated `draft` schema on the exposed
   * list.
   *
   * Same reasoning as the tier above: only a caller that has loaded the schema can say, and left
   * unset the list is today's, which is correct for every project with no versioned model.
   */
  drafts?: boolean
  /**
   * Whether the schema declares any topic, which puts the generated `topics` schema on the exposed
   * list. Resolved like `drafts`: a caller that has loaded the schema can say; left unset,
   * `writeSelfHostCompose` reads the project's schema itself.
   */
  topics?: boolean
  /** Whether the schema declares any queue, which exposes `queues`. Resolved like `topics`. */
  queues?: boolean
  /**
   * The host file holding the keyspace password, when the project names one with
   * SUPATYPE_KEYSPACE_PASSWORD_FILE: read, checked and made absolute by `writeSelfHostCompose`.
   * Unset, the db and the server are given SUPATYPE_KEYSPACE_PASSWORD from .env.
   */
  keyspacePasswordFile?: string
  /**
   * The `uid:gid` the server runs as, from {@link hostServerUser}. Unset, it runs as its image's own
   * user (1000).
   */
  serverUser?: string
}

/** The image's own user, which the server runs as when no host user is given. */
const SERVER_IMAGE_UID = 1000

/**
 * How long Docker gives the server to stop before it kills it, in seconds. On SIGTERM the server
 * drains for up to one minute, a queue handler's running batch included (`ShutdownGrace` in
 * supatype/server), so this is above that. Docker's 10 s default cut the batch off.
 */
const SERVER_STOP_GRACE_SECONDS = 90

/** Who the CLI is running as, and on what, for {@link hostServerUser}. */
export interface HostIdentity {
  platform: NodeJS.Platform
  uid: number | undefined
  gid: number | undefined
}

function currentHostIdentity(): HostIdentity {
  return { platform: process.platform, uid: process.getuid?.(), gid: process.getgid?.() }
}

/**
 * The user the server should run as so it can write the project's .supatype folder: the app MCP
 * switches (mcp-switch.json) and the cache settings (api-config.json) are its runtime state. Its
 * image runs as 1000, and on a Linux host the folder belongs to whoever ran the CLI, so on any other
 * user every write answered "permission denied". Running it as that user makes the files belong to
 * the same person on both sides.
 *
 * Nothing on Windows and macOS, where Docker Desktop maps ownership across the bind mount itself.
 * Nothing for root, so the server never runs as root: {@link giveServerStateToImageUser} hands the
 * folder to the image's user instead.
 */
export function hostServerUser(host: HostIdentity = currentHostIdentity()): string | undefined {
  if (host.platform !== "linux" || host.uid === undefined || host.gid === undefined) return undefined
  if (host.uid === 0) return undefined
  return `${host.uid}:${host.gid}`
}

/**
 * For a CLI run as root on Linux, where the server keeps its image's user: the .supatype folder and
 * the state files the server rewrites are given to that user, so it can write them. Root's own
 * access is unchanged.
 */
function giveServerStateToImageUser(cwd: string, host: HostIdentity = currentHostIdentity()): void {
  if (host.platform !== "linux" || host.uid !== 0) return
  const dir = join(cwd, ".supatype")
  for (const path of [dir, join(dir, "api-config.json"), join(dir, "mcp-switch.json")]) {
    if (existsSync(path)) chownSync(path, SERVER_IMAGE_UID, SERVER_IMAGE_UID)
  }
}

/** The server's `user:` line, when it runs as a host user. */
function serverUserLine(serverUser: string | undefined): string {
  if (serverUser === undefined) return ""
  if (!/^\d+:\d+$/.test(serverUser)) throw new Error(`serverUser must be uid:gid, got "${serverUser}"`)
  return `    # The host user, so the server can write its state in .supatype on a Linux host (hostServerUser).
    user: "${serverUser}"
`
}

/**
 * SC3: the functions worker runs user code, so it does not share the stack's network. It sits on
 * `functions` with the gateway only (Kong, and the server, which calls the worker): the database,
 * the keyspace, storage, its object store and the control plane cannot be reached from it, and a
 * function reaches the project through the API like any other client. The control plane's secret
 * stays as defence in depth.
 *
 * A project that handed functions a direct database URL naming `db` also gets `functions-db`, which
 * holds the worker and Postgres and nothing else.
 */
export const FUNCTIONS_NETWORK = "functions"
export const FUNCTIONS_DB_NETWORK = "functions-db"

/** A service's `networks:` list. */
function networksClause(networks: readonly string[]): string {
  return `    networks:\n${networks.map((network) => `      - ${network}\n`).join("")}`
}

/** The top-level `networks:` section: compose creates `default` itself. */
function networksBlock(functionsDb: boolean): string {
  return `networks:\n  ${FUNCTIONS_NETWORK}: {}\n${functionsDb ? `  ${FUNCTIONS_DB_NETWORK}: {}\n` : ""}`
}

/**
 * Every container's log, rotated: 0.9.1 release test RB8.
 *
 * With no `logging:` a container writes to the daemon's default driver, and on a Linux server that
 * is `json-file` with no size limit at all. An idle stack's Postgres wrote about 0.8 GB a day there,
 * so the disk of the server the deploy guide describes filled in weeks and the database stopped.
 * Docker Desktop's `local` default rotates, which is why nobody saw it on a laptop.
 *
 * `json-file` rather than `local` because it is what `docker logs` and every log shipper read
 * without configuration. The sizes come from `.env`, as every other knob in this file does: the file
 * is regenerated on every write, so an edit to it would not last.
 */
const LOGGING_ANCHOR = `x-logging: &default-logging
  driver: json-file
  options:
    max-size: "\${SUPATYPE_LOG_MAX_SIZE:-10m}"
    max-file: "\${SUPATYPE_LOG_MAX_FILE:-5}"
`

/** A service's `logging:` line, pointing at {@link LOGGING_ANCHOR}. */
const LOGGING = "    logging: *default-logging"

/**
 * A long-running service's restart policy: restarted when it fails, five times at most. Never a
 * one-shot tool (`schema-engine`), which is meant to exit.
 *
 * 0.9.2 release test (N-FF11): only the server had one. A storage service that refused its S3
 * settings exited 1 under policy `no` and stayed down, and so did any service that failed on
 * something transient, a store or database still starting. Bounded, as the server's always was,
 * rather than `unless-stopped`: a real misconfiguration ends exited with its reason in its log, which
 * is what the CLI's watch on a starting stack looks for (stack-exit-watch.ts), instead of
 * restarting for ever.
 */
const RESTART = "    restart: on-failure:5"

/** A long-running service's {@link LOGGING} and {@link RESTART} lines, which nearly every service has together. */
const SERVICE_DEFAULTS = `${LOGGING}\n${RESTART}`

/** Whether `url` (functions' direct database URL) names the stack's own `db` service. */
export function namesComposeDatabase(url: string): boolean {
  try {
    return new URL(url.trim()).hostname === "db"
  } catch {
    return false
  }
}

export function renderSelfHostCompose(
  config: SupatypeProjectConfig,
  cwd: string = process.cwd(),
  options?: SelfHostComposeOptions,
): string {
  const mounts = projectMounts(cwd, preferredFunctionsPathFromProject(config, cwd))
  // The server alone gets the functions directory writable (see functionsMount); the worker keeps
  // the read-only project.
  const functionsBind =
    mounts.functionsDir === undefined
      ? ""
      : `      # The functions directory is writable too: setting a function secret makes the auth server write
      # .env.local and .env.<name>.local into it, which failed with "read-only file system" under the
      # project mount above.
${mounts.functionsDir}
`
  const external = usesExternalDatabase(config)
  // Both halves come from the caller because both need the schema loaded, which this renderer does
  // not do. See `SelfHostComposeOptions`. One call, so the exposed schemas and the search path
  // pg_graphql reflects are always decided by the same tier.
  const postgrestSchemas = postgrestSchemaEnv(config, {
    ...(options?.fieldMaskingTier !== undefined && { tier: options.fieldMaskingTier }),
    drafts: options?.drafts === true,
    topics: options?.topics === true,
    queues: options?.queues === true,
  })
  const ownerUrl = ownerDatabaseUrl(config)
  // the auth driver wants the `postgres://` spelling; an external URL is used as given.
  const authUrl = external ? ownerUrl : ownerDatabaseUrl(config, "postgres")
  // An external URL may already carry query parameters (`?sslmode=require` is common on managed
  // providers), and appending a second `?` produces a DSN that fails to parse.
  const authSearchPathSeparator = externalDatabaseUrl(config)?.includes("?") ? "&" : "?"
  const postgrestUrl = postgrestDatabaseUrl(config)
  const sqlEditorUrl = sqlEditorDatabaseUrl(config)
  const mcpDataUrl = mcpDataDatabaseUrl(config)
  const devLocal = options?.devLocal === true
  const ownBucket = keepsFilesInOwnBucket(config, devLocal)
  // An external database is not on any network of this stack.
  const functionsDb = options?.functionsDatabase === true && !external
  const gatewayNetworks = networksClause(["default", FUNCTIONS_NETWORK])
  const tlsEnabled = selfHostTlsEnabled(config, devLocal)
  const domain = config.server.domain?.trim() ?? ""
  // When TLS is on, default external URLs to https://<domain> so auth links/redirects use HTTPS.
  // Otherwise Kong's published port, which a fixed 18473 was not once SUPATYPE_KONG_PORT moved it.
  const externalUrlFallback = tlsEnabled ? `https://${domain}` : `http://localhost:${KONG_HOST_PORT}`
  const siteUrlFallback = tlsEnabled ? `https://${domain}` : "http://localhost:3000"
  // The project's public address, as a compose reference: API_EXTERNAL_URL, which `supatype dev`
  // writes as the gateway's localhost address and a self-host operator sets to their domain. One
  // expression for every service told its public address, so no two can disagree.
  const publicApiUrl = `\${API_EXTERNAL_URL:-${externalUrlFallback}}`
  // OAuth providers hang their default callback off the same public URL the server is told it has.
  const authProviderEnv = composeAuthProviderEnv(config, publicApiUrl)
  // SAML's service provider sits under the same public URL, at /auth/v1 like the OAuth callback.
  const samlEnv = composeSamlEnv(config, publicApiUrl)
  // The database encryption key: ENCRYPT is always true or false, and the key lines are required only when on.
  const dbEncryptionEnv = composeDbEncryptionEnv(readDbEncryption(readEnvFile(cwd)).enabled).trimEnd()
  // The secrets the integration definitions name with env("NAME"), as SUPATYPE_INTEGRATION_<NAME> read from .env.
  const integrationEnv = composeIntegrationEnv(projectIntegrationSecretNames(cwd, config, warn))
  // Hooks, captcha, password, session, MFA, phone and rate limit settings: only what the config states.
  const authGroupsEnv = composeAuthGroupsEnv(config)
  const studioHostDev = devLocal && hasStudioOverride(config)
  const appEnv = serverAppEnvForCompose(config, devLocal, cwd)
  const staticDir = appStaticDir(config)
  // functions.path and the project root, as the containers see them. These were hardcoded to
  // /project/functions and /project/hooks, so a project keeping its functions anywhere else had every
  // one of them answer 404 in the stack while native dev served them.
  const functionsDir = containerProjectPath(
    cwd,
    preferredFunctionsPathFromProject(config, cwd),
    config.functions?.path !== undefined ? "functions.path" : "supatype.root",
  )
  const hooksDir = containerProjectPath(cwd, hooksPathFromProject(config, cwd), "supatype.root")
  const composeProject = composeProjectName(config.project.name)
  const studioService = studioServiceBlock()
  const studioBlock = studioHostDev
    ? ""
    : `
  studio:
${studioService}
${SERVICE_DEFAULTS}
    environment:
      SUPATYPE_CLOUD_JSON: '${studioRuntimeJson(config, publicApiUrl)}'
    expose:
      - "3002"
`
  const kongDependsOn = studioHostDev
    ? `      - server
      - control-plane`
    : `      - server
      - studio
      - control-plane`
  // The database is always reachable from the host.
  //
  // It used to be published in dev only when something was known to need it, which was a host
  // engine build or a project that had named `SUPATYPE_DEV_DB_PORT`. Seeding is now a host
  // process: the CLI resolves a connection string and the engine connects over TCP. Under the old
  // rule a fresh `supatype init` produced a stack whose database nothing on the host could reach,
  // so the first `supatype seed` got ECONNREFUSED and the remedy was an environment variable
  // nobody had reason to know about.
  //
  // This exposes nothing new: the dev port below is bound to `127.0.0.1`, so it is reachable from
  // this machine and from nowhere else.
  // A topic opens the Kafka port; with an external database there is no listener of ours to open.
  const kafka = composeOpensKafka(config, cwd, options?.topics === true)
  const dbPorts = publishesDbToHost(config) ? composeDbPortsBlock(devLocal, kafka) : ""
  // Host ports, every one of them overridable.
  //
  // Kong's has been `${SUPATYPE_KONG_PORT:-18473}` for as long as `supatype dev` has picked a free
  // one per project and written it back to .env. These three were fixed literals, so the second
  // project on a machine could not start: Docker refuses the bind and compose reports only that
  // the stack would not come up, naming no port. Two projects side by side is the normal case
  // here (this repository ships eight examples), so a literal is the wrong default.
  //
  // Defaults are the previous literals. The bind address is loopback unless
  // SUPATYPE_PUBLISH_ADDRESS says otherwise (fresh-user test C8): neither service needs to be
  // reached from off the machine, Kong is the way in. Allocating them per project the way the Kong port is allocated is the follow-up; this
  // makes a second stack possible rather than automatic.
  const serverPorts = devLocal
    ? ""
    : `    ports:
      - "${SELF_HOST_BIND}\${SUPATYPE_SERVER_PORT:-9999}:9999"
`
  const seaweedPorts = devLocal
    ? ""
    : `    ports:
      - "${SELF_HOST_BIND}\${SUPATYPE_SEAWEEDFS_PORT:-8333}:8333"
`
  // One source for the credentials: the server is configured with them and the storage service is
  // handed them, and a mismatch does not fail at start, it fails at the first upload.
  const objectStoreBlock = ownBucket ? "" : `  seaweedfs:
    # Identities come from a config file rather than env vars, and the anonymous identity is
    # deliberately absent: a bucket is public because of its policy, never because the server is
    # open. Written beside this file by the same generator, so the two cannot drift.
    image: \${SUPATYPE_SEAWEEDFS_IMAGE:-${SEAWEEDFS_IMAGE}}
${SERVICE_DEFAULTS}
    command: server -dir=/data -s3 -s3.port=8333 -s3.config=/etc/seaweedfs/s3.json
    environment:
      # Read by nothing inside. The object store loads s3.json only when it starts, so the login is
      # named here to make compose restart it whenever the login changes, as it does storage.
      SUPATYPE_S3_LOGIN: "${OBJECT_STORE_ACCESS_KEY}:${OBJECT_STORE_SECRET_KEY}"
    volumes:
      - storage-data:/data
${mounts.seaweed}
    healthcheck:
      # Any HTTP status line means the S3 endpoint is listening, which is the whole question.
      # Success cannot be "HTTP 200": an unauthenticated GET on the root answers 403 by design,
      # because the anonymous identity is deliberately absent from s3.json.
      test: ["CMD-SHELL", "wget -q -S -O /dev/null http://127.0.0.1:8333 2>&1 | grep -q 'HTTP/'"]
      interval: 3s
      timeout: 3s
      retries: 20
      start_period: 5s
${seaweedPorts}`
  // 0.9.2 release test (N-RB2): the keyspace requires the project's password where the image takes
  // one, and everything that talks RESP to it is handed the same value from .env, or the same file
  // (R2-S16).
  const keyspacePasswordFile = options?.keyspacePasswordFile
  const keyspaceAuthEnv = keyspacePasswordEnv(config, keyspacePasswordFile)
  const keyspaceMount = keyspacePasswordMount(config, keyspacePasswordFile)
  // The second listener is the functions worker's (kong-config.ts, WORKER_LISTEN_PORT). It is in
  // KONG_PROXY_LISTEN so the worker's forwarding headers survive, and in no `ports:` mapping below.
  const kongListen = ["0.0.0.0:8000", `0.0.0.0:${WORKER_LISTEN_PORT}`, ...(tlsEnabled ? ["0.0.0.0:8443 ssl"] : [])].join(", ")
  const kongTlsEnv = tlsEnabled
    ? `      KONG_LUA_SSL_TRUSTED_CERTIFICATE: system
      KONG_LUA_SSL_VERIFY_DEPTH: "2"
${keyspaceAuthEnv}`
    : ""
  const kongBind = devLocal ? SELF_HOST_BIND : ""
  const kongPorts = tlsEnabled
    ? `      - "80:8000"
      - "443:8443"`
    : `      - "${kongBind}${KONG_HOST_PORT}:8000"`
  // The RESP server the response cache and Kong's ACME certificates use.
  // Either a Valkey sidecar, or pg_keyspace inside the Postgres container --
  // one stateful service instead of two.
  const keyspaceInPg = keyspaceInPostgres(config)
  const respHost = keyspaceInPg ? "db" : "valkey"
  const valkeyBlock = keyspaceInPg
    ? `  # No \`valkey\` service: cache.provider is "pg_keyspace", so the RESP keyspace is
  # served by the \`db\` container on :6379. See extensions/pg_keyspace in supatype/postgres.
`
    : `
  valkey:
    image: \${SUPATYPE_VALKEY_IMAGE:-${VALKEY_IMAGE}}
${SERVICE_DEFAULTS}
    command: ["valkey-server", "--appendonly", "yes"]
    expose:
      - "6379"
    volumes:
      - valkey-data:/data
`
  // With the keyspace inside Postgres, waiting on `db` is already what every
  // other service does, so Kong needs no extra dependency of its own.
  const kongValkeyDepends = keyspaceInPg ? "" : "\n      - valkey"
  const tlsHintComment = tlsEnabled
    ? ""
    : `  # HTTPS is off. To enable automatic TLS (Let's Encrypt) for production, set in supatype.config.ts:
  #   server: { mode: "standalone", domain: "your.domain", tls: { email: "you@example.com" } }
  # then re-run \`supatype self-host compose up -d\`. Kong publishes :80/:443 and provisions certs automatically.
`
  // An external database is not ours to declare a volume for.
  const volumes = `${external ? "" : `  ${DB_VOLUME_KEY}:\n`}${ownBucket ? "" : "  storage-data:\n"}${keyspaceInPg ? "" : "  valkey-data:\n"}`
  const volumesBlock = volumes === "" ? "" : `volumes:\n${volumes}`

  // `depends_on` for the services that talk to Postgres. With an external database there is no
  // container to wait on, so the clause disappears entirely and each service retries on connect
  // instead: which is also what covers a database that restarts *after* boot, something no
  // healthcheck ever did.
  const dbDependencyClause = external
    ? ""
    : `      db:
        condition: service_healthy
`
  const dbDependency = external ? "" : `    depends_on:\n${dbDependencyClause}`
  const serverImage = `\${SUPATYPE_SERVER_IMAGE:-\${SUPATYPE_AUTH_IMAGE:-${RELEASE_IMAGES.server}}}`
  const mcpBlock = mcpServiceBlock({ projectRef: config.project.name, publicApiUrl, serverImage })

  // Storage waits for the object store, not only the database.
  //
  // seaweedfs had no healthcheck and nothing depended on it, so compose started it alongside
  // storage rather than before it. Storage would then accept a bucket creation before seaweedfs
  // was listening, and every bucket in the schema failed with `connect ECONNREFUSED <ip>:8333`
  // while the metadata row was written anyway. Measured on a live stack: seaweedfs started twelve
  // minutes after storage with RestartCount 0, so it was ordered late rather than crashing.
  //
  // A later push succeeds, which is exactly what made it read as an intermittent mystery. It
  // lands on the first push after a stack comes up, which is the first push a new user ever runs.
  const storageDependency = ownBucket ? dbDependency : `    depends_on:
${dbDependencyClause}      seaweedfs:
        condition: service_healthy
`

  // Realtime, omitted entirely when the project has turned it off.
  //
  // Not started-and-disabled: the service degrades gracefully on its own (it reports the reason on
  // /health/ready rather than crash-looping), so this switch is for the operator who has read
  // `supatype db check`, knows their database cannot do logical decoding, and would rather not run a
  // container that can only report that. The server then has no realtime URL, which is what makes
  // subscription requests fail with a clear route error instead of hanging against a dead upstream.
  const realtime = realtimeEnabled(config)
  // realtime.channels and realtime.recheckSeconds in the config, as the defaults a .env value overrides.
  const realtimeDefaults = realtimeServiceDefaults(config)
  const realtimeBlock = realtime
    ? `  realtime:
    image: ${inRepoImage("realtime")}
${SERVICE_DEFAULTS}
    expose:
      - "4000"
      - "4001"
    environment:
      PORT: "4000"
      # The Studio inspector's admin API, for the control plane only: the gateway routes every
      # path under /realtime/v1 to 4000, so this is a port nothing routes to, never published,
      # and it answers only the service-role key.
      ADMIN_PORT: "4001"
      DATABASE_URL: "${ownerUrl}"
      JWT_SECRET: \${JWT_SECRET:?JWT_SECRET is missing from .env}
      SLOT_NAME: supatype_realtime
      # Matches the publication the supatype/postgres image creates. Read by nothing today,
      # wal2json decodes from the slot, and kept for a future pgoutput decoder.
      PUBLICATION_NAME: supatype_realtime
      # debug also logs each change a subscriber's access rules withheld; info logs only the
      # changes realtime could not judge. Set REALTIME_LOG_LEVEL in .env to change it.
      REALTIME_LOG_LEVEL: \${REALTIME_LOG_LEVEL:-info}
      # docs/realtime.md: declared can only tighten realtime.channels; the re-check interval in
      # seconds. Empty, the service's own defaults apply.
      REALTIME_CHANNELS: \${REALTIME_CHANNELS:-${realtimeDefaults.REALTIME_CHANNELS ?? ""}}
      REALTIME_CHANNEL_RECHECK_S: \${REALTIME_CHANNEL_RECHECK_S:-${realtimeDefaults.REALTIME_CHANNEL_RECHECK_S ?? ""}}
      # How often, in seconds, sessions of open sockets are checked so a sign-out closes them.
      REALTIME_SESSION_CHECK_S: \${REALTIME_SESSION_CHECK_S:-}
${dbDependency}`
    : `  # No \`realtime\` service: database.external.realtime is false. Subscriptions are
  # unavailable; REST, storage, auth and functions are unaffected.
`
  const realtimeDependency = realtime
    ? `      realtime:
        condition: service_started
`
    : ""
  const realtimeServerEnv = realtime ? "      SUPATYPE_REALTIME_URL: http://realtime:4000" : ""
  // Absent when realtime is off, which is how the control plane knows to answer the inspector 501.
  const realtimeControlPlaneEnv = realtime ? "      REALTIME_ADMIN_URL: http://realtime:4001\n" : ""

  // pg_keyspace registers background workers and requests shared memory at
  // postmaster start, so it has to be in `shared_preload_libraries` -- there is
  // no runtime toggle. The image turns it on from the environment
  // (SUPATYPE_KEYSPACE_ENABLED) and writes the configuration itself, which is
  // why this does not restate the preload list: the entrypoint appends
  // pg_keyspace to the image's own list, in the right place (before
  // supatype_mask, so the mask stays outermost and the image's
  // pg_keyspace.require_mask = on is satisfied rather than refusing to serve).
  // Restating it here would be a copy that goes stale the first time the image
  // adds a library.
  //
  // Durability is `ephemeral` for everything, with ACME the one exception.
  // A response cache that went through the WAL would put this stack's busiest
  // write on disk to keep a copy of something that expires in seconds; a
  // certificate that did not survive `docker compose restart db` would be
  // re-issued against Let's Encrypt's rate limits, or fail. So the default is
  // the cheap one and the certificates are named.
  //
  // `kong_acme:` is not a guess. Kong's ACME plugin prefixes every key it
  // stores with it and enforces that prefix in its own reserved_words.lua;
  // proven on a live instance, where both ACME keys survived `kill -9` under
  // this exact configuration and the response-cache key did not.
  //
  // It is set whether or not TLS is on today. The override costs nothing when
  // no key matches it, and a stack that turns TLS on later should not need a
  // database restart before its certificates are safe to store.
  const durablePrefixes = config.cache?.durablePrefixes ?? []
  const durabilityOverrides = [ACME_KEY_PREFIX, ...durablePrefixes]
    .map((prefix) => `${prefix}=durable`)
    .join(", ")

  // Sizing is shared memory, reserved at postmaster start whether or not the
  // cache is used, so the defaults are a self-hosted stack's floor rather than
  // the extension's own (1M keys x 512 B reserves ~689 MiB per worker before
  // rings and row cache). These are measured on a live PG16 build, not derived:
  // this profile reserves ~235 MiB, of which ~16 MiB is a fixed row-cache
  // directory that rowcache_mb does not describe and cannot be declined.
  const keyspaceDbEnv = keyspaceInPg
    ? `      # The RESP keyspace, in place of a Valkey sidecar. The image writes
      # /etc/postgresql-custom/pg_keyspace.conf from these before any server starts.
      SUPATYPE_KEYSPACE_ENABLED: "1"
      # Durable keys are rows in this database; without it they land in \`postgres\`.
      SUPATYPE_KEYSPACE_DATABASE: \${POSTGRES_DB:-supatype}
      SUPATYPE_KEYSPACE_DURABILITY: ephemeral
      SUPATYPE_KEYSPACE_DURABILITY_OVERRIDES: "${durabilityOverrides}"
      SUPATYPE_KEYSPACE_KEYS: "200000"
      SUPATYPE_KEYSPACE_RING_MB: "16"
      SUPATYPE_KEYSPACE_ROWCACHE_MB: "64"
      # Mode B, the row cache itself. The segment above is reserved either way; these two decide
      # whether anything decodes into it or serves from it, and the image refuses readthrough
      # without decode because that pair serves stale rows forever rather than merely wasting
      # memory.
      #
      # From .env rather than a literal, because only a push can answer this: the switches follow
      # whether any model declares \`cache: { rows: true }\`, and \`self-host compose render\` runs
      # with no schema in hand. Default off, so a project that declares no row cache does not pin
      # WAL behind a replication slot it never reads.
      SUPATYPE_KEYSPACE_ROWCACHE_DECODE: "\${SUPATYPE_KEYSPACE_ROWCACHE_DECODE:-0}"
      SUPATYPE_KEYSPACE_ROWCACHE_READTHROUGH: "\${SUPATYPE_KEYSPACE_ROWCACHE_READTHROUGH:-0}"
      # Both decoders this stack runs, because the image's setting REPLACES the allowlist.
      #
      # Turning the row cache on makes the entrypoint write
      # \`output_plugin_libraries = 'supacache_keys'\`, and PostgreSQL then refuses every other
      # plugin. Realtime decodes with wal2json, so a project that declared \`cache: { rows: true }\`
      # silently lost realtime: the service stayed up, answered /health/ready with 200, and logged
      # \`library "wal2json" may not be used as an output plugin\` once a second while every
      # subscription reported SUBSCRIBED and delivered nothing.
      #
      # Named here rather than left to the image because only this file knows both features are in
      # the same stack.
      SUPATYPE_KEYSPACE_OUTPUT_PLUGIN_LIBRARIES: "supacache_keys, wal2json"
${keyspaceAuthEnv}`
    : ""

  // Not published to the host: the keyspace is reachable to the compose network
  // (server, Kong) and nothing else. A RESP port on a public interface is an
  // unauthenticated read of every cached response.
  const keyspaceExpose = keyspaceInPg
    ? `    expose:
      - "6379"
`
    : ""

  const dbServiceBlock = external
    ? `  # No \`db\` service: database.external points this stack at a Postgres it does not manage.
  # Every service reads \${DATABASE_URL} from .env, and \`supatype db check\` reports what that
  # database still needs (roles, extensions, wal_level for realtime).
`
    : `  db:
    image: \${SUPATYPE_POSTGRES_IMAGE:-${configuredPostgresImage(config).ref ?? RELEASE_IMAGES.postgres}}
    # Docker's tini as PID 1, so postgres is not. PID 1 adopts every orphan in the container, and
    # Postgres 17 restarts the whole server when an adopted child it never forked exits non-0/1,
    # which is what a health check killed on timeout leaves behind (an orphaned pg_isready, exit 2).
    init: true
${SERVICE_DEFAULTS}
${functionsDb ? networksClause(["default", FUNCTIONS_DB_NETWORK]) : ""}    environment:
      POSTGRES_USER: \${POSTGRES_USER:-supatype_admin}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is missing from .env}
      POSTGRES_DB: \${POSTGRES_DB:-supatype}
      # Read by the image's init to password the \`authenticator\` role PostgREST connects as.
      AUTHENTICATOR_PASSWORD: \${AUTHENTICATOR_PASSWORD:?AUTHENTICATOR_PASSWORD is missing from .env}
      # Read by the image's bootstrap to password \`supatype_sql_editor\`, Studio's SQL editor login.
      SUPATYPE_SQL_EDITOR_PASSWORD: \${SUPATYPE_SQL_EDITOR_PASSWORD:?SUPATYPE_SQL_EDITOR_PASSWORD is missing from .env}
      # Read by the image's bootstrap to password supatype_mcp_data, the app MCP's data login.
      SUPATYPE_MCP_DATA_PASSWORD: \${SUPATYPE_MCP_DATA_PASSWORD:-}
      # How long pg_ctl waits for a server it starts, 60 seconds unless set. The first start runs
      # first-time setup on a temporary server started by pg_ctl, after initdb and before
      # POSTGRES_DB is created. On a slow machine pg_ctl gave up, the container exited and was
      # restarted onto the data directory initdb had left, and the image then skipped first-time
      # setup: Postgres ran with no project database.
      PGCTLTIMEOUT: "600"
${keyspaceDbEnv}${kafka ? kafkaDbEnv() : ""}${dbPorts}${keyspaceExpose}    volumes:
      - ${DB_VOLUME_KEY}:/var/lib/postgresql/data
${keyspaceMount}${kafka ? kafkaTlsMounts(cwd) : ""}    healthcheck:
      # -h 127.0.0.1 forces TCP. Without it \`pg_isready\` uses the Unix socket, which the
      # entrypoint's temporary init server is already listening on while TCP is still refused,
      # so the container reported healthy, \`depends_on: service_healthy\` released, and every
      # service that connects over the network died with ECONNREFUSED on first boot. PostgREST
      # survived only because it retries. Observed on a clean stack: server, storage and
      # realtime all exited 1 while db said "healthy".
      # Exec form, with pg_isready's own -t 2 under the 5s timeout below: shell form forks it under
      # sh, and when compose times a check out it kills the sh and orphans pg_isready.
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "\${POSTGRES_USER:-supatype_admin}", "-d", "\${POSTGRES_DB:-supatype}", "-t", "2"]
      interval: 5s
      timeout: 5s
      # First boot runs initdb plus every bootstrap migration. Failures inside the start period
      # do not count against retries, so a slow init waits rather than being declared unhealthy.
      start_period: 90s
      retries: 20

`

  return `# Generated by supatype self-host compose
# Kong → supatype-server (unified gateway) → internal PostgREST / storage / etc.
# Named, so a compose command run by hand reaches this stack instead of starting a second one
# under the folder's name. \`supatype self-host compose restart <service>\` saves running one.
name: ${composeProject}
${LOGGING_ANCHOR}services:
${dbServiceBlock}  postgrest:
    image: ${POSTGREST_IMAGE}
${SERVICE_DEFAULTS}
    expose:
      - "3000"
    environment:
      # Connects as \`authenticator\`, not \${POSTGRES_USER}, which is a superuser, and a
      # superuser session may SET ROLE to any role in the cluster, so a request whose JWT
      # named one got it. \`authenticator\` is NOINHERIT with membership in only
      # anon/authenticated/service_role, so the same SET ROLE is refused.
      #
      # Its own credential, not POSTGRES_PASSWORD: yours is for direct SQL access and
      # rotating it must not take the REST API down. \`supatype init\` generates this.
      PGRST_DB_URI: ${postgrestUrl}
      # Derived from schema.pg_schema (or schema.api_schemas). Hardcoding this is why choosing a
      # non-public pg_schema used to give a correct push and an API that answered PGRST106 for
      # everything: the engine moved and PostgREST was never told.
      PGRST_DB_SCHEMA: "${postgrestSchemas.PGRST_DB_SCHEMA}"
      PGRST_DB_ANON_ROLE: anon
      PGRST_JWT_SECRET: \${JWT_SECRET:?JWT_SECRET is missing from .env}
      # The audience the server issues sessions with (SUPATYPE_JWT_AUD). A token naming only another
      # audience, such as an MCP client's, is refused; the API keys name none and still work.
      PGRST_JWT_AUD: authenticated
      # Also the search path pg_graphql reflects: "api" under tier 2, so GraphQL serves the masked
      # views and never the base tables, and "public" otherwise. Decided by the same tier as above.
      PGRST_DB_EXTRA_SEARCH_PATH: ${postgrestSchemas.PGRST_DB_EXTRA_SEARCH_PATH}
      PGRST_DB_POOL: 3
${hookActorLines(config)}${dbDependency}
  storage:
    image: ${inRepoImage("storage")}
${SERVICE_DEFAULTS}
    expose:
      - "5000"
    environment:
      PORT: 5000
      DATABASE_URL: "${ownerUrl}"
      JWT_SECRET: \${JWT_SECRET:?JWT_SECRET is missing from .env}
${storageS3Env(ownBucket)}      # Bytes, -1 for unlimited. A self-hosted project has no plan, so it has no limits until .env
      # sets one; the service on its own defaults to the free tier's 1 GiB quota and 50 MB files.
      PROJECT_TIER: \${PROJECT_TIER:-enterprise}
      STORAGE_QUOTA: \${STORAGE_QUOTA:--1}
      TIER_MAX_UPLOAD_SIZE: \${TIER_MAX_UPLOAD_SIZE:--1}
      MAX_UPLOAD_SIZE: \${MAX_UPLOAD_SIZE:--1}
${storageDependency}
  functions-worker:
    image: ${inRepoImage("functions-worker")}
${SERVICE_DEFAULTS}
    # An init as PID 1 passes the stop signal on: without one the worker ignored SIGTERM, and every
    # restart a deploy made waited out the whole stop timeout.
    init: true
    # Time to drain the requests in flight before Docker kills it, above the worker's own drain: one
    # Docker killed it 3 s after SIGTERM. The control plane's restart passes the same.
    stop_grace_period: ${FUNCTIONS_WORKER_STOP_GRACE_SECONDS}s
    expose:
      - "8001"
${networksClause([FUNCTIONS_NETWORK, ...(functionsDb ? [FUNCTIONS_DB_NETWORK] : [])])}    volumes:
${mounts.projectReadOnly}
    environment:
      # Deno colours an error's text whether or not it writes to a terminal, and a function's error
      # reaches its caller as JSON (DENO_ENV in native-dev-env.ts).
      NO_COLOR: "1"
      SUPATYPE_FUNCTIONS_ROOT: ${functionsDir}
      SUPATYPE_DENO_FUNCTIONS_DIR: ${functionsDir}
      # Model hooks, served by this same worker under a hooks/ route the gateway refuses from
      # outside. One worker rather than two: a second container would cost a pod per project on
      # cloud, for isolation the route boundary already provides.
      SUPATYPE_HOOKS_ROOT: ${hooksDir}
      # The project is mounted whole, so the worker denies function code its env files and credentials.
      SUPATYPE_PROJECT_DIR: /project
      # What \`functions env set\` gives the project: the control plane writes it under the project it
      # mounts at /project, and the worker reads it on every call.
      SUPATYPE_FUNCTION_ENV_FILE: /project/.supatype/function-env.json
      # How long requests in flight get to finish when the worker is stopped: under its stop grace
      # above, so it exits by itself before Docker kills it. Its own default is dev's 4 s.
      SUPATYPE_FUNCTIONS_DRAIN_MS: "${FUNCTIONS_WORKER_DRAIN_MS}"
${functionsErrorDetailsEnv(devLocal)}      # Every log line the worker writes carries this, and on cloud it is the label Loki indexes
      # each project's logs under. Without it a line is collected and filed under no project, which
      # is the same as losing it.
      SUPATYPE_PROJECT_REF: ${JSON.stringify(config.project.name)}
      PORT: "8001"
      # In-compose loopback to Kong (not API_EXTERNAL_URL / localhost, unreachable from this container).
      # Kong's worker listener, never published: it keeps the St-Forwarded-For and St-Forwarding-Secret
      # this worker adds, where port 8000 removes them (kong-config.ts, D14).
      SUPATYPE_URL: http://kong:${WORKER_LISTEN_PORT}
      SUPATYPE_INTERNAL_URL: http://kong:${WORKER_LISTEN_PORT}
      # ctx.publicUrl: the address a browser or an app uses, for links a function gives to people.
      # The same value the server is told is its own, never a name only this stack resolves.
      SUPATYPE_PUBLIC_URL: ${publicApiUrl}
      SUPATYPE_ANON_KEY: \${ANON_KEY:-}
      # Present so the worker can hand it to hooks, which are procedural and unreachable from
      # outside: and to the public functions named below. Withheld from every other handler before
      # any of them is imported: a function is a public endpoint, and an ambient admin credential made
      # each one able to read past every access rule in the schema.
      SUPATYPE_SERVICE_ROLE_KEY: \${SERVICE_ROLE_KEY:-}
      SUPATYPE_SERVICE_ROLE_ROUTES: "${serviceRoleRoutes(config).join(",")}"
      # The list every deploy writes (functions.serviceRole), read on every call, so a route taken off
      # it loses the key on its next call; the list above applies until the first deploy writes it.
      SUPATYPE_SERVICE_ROLE_ROUTES_FILE: /project/.supatype/${SERVICE_ROLE_ROUTES_FILE}
      # The manifest the server reads: a hook route with no code is a 503 only when it names that
      # hook, so a hook the server would call is never taken for one it would not.
      SUPATYPE_MANIFEST_PATH: /project/.supatype/manifest.json
      # A direct database connection for functions, off unless asked for.
      #
      # The worker reads SUPATYPE_DB_URL and exposes it as \`ctx.dbUrl\`, and nothing here ever set
      # it, so the field was permanently undefined on self-host and a function reaching for it got
      # no value and no explanation.
      #
      # Deliberately its own variable rather than the project's DATABASE_URL. That one is the owner
      # DSN every service already uses, and wiring it through by default would hand every function
      # a connection that bypasses access rules, field masking and model hooks, none of which live
      # in the database. Naming a separate variable makes it a decision: set it to the owner URL
      # and accept that, or to a role you restricted yourself.
      SUPATYPE_DB_URL: \${SUPATYPE_FUNCTIONS_DB_URL:-}
      STRIPE_SECRET_KEY: \${STRIPE_SECRET_KEY:-}
      STRIPE_WEBHOOK_SECRET: \${STRIPE_WEBHOOK_SECRET:-}
      SITE_URL: \${SITE_URL:-${publicApiUrl}}
      # Added to this worker's calls to the stack's own address, so the auth server believes the end
      # user's address they pass on. Withheld from function code by the worker.
      ${forwardingSecretRequired()}
      # The server signs the calls only the platform makes with it (hooks, _logs, _functions), and the
      # worker refuses those unsigned. Withheld from function code by the worker.
      ${WORKER_SECRET_REQUIRED}
${dbDependency}
${realtimeBlock}
  control-plane:
    image: ${inRepoImage("control-plane")}
${SERVICE_DEFAULTS}
    expose:
      - "8080"
    volumes:
${mounts.projectWritable}
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      PORT: "8080"
      SUPATYPE_PROJECT_REF: ${JSON.stringify(config.project.name)}
      SUPATYPE_PROJECT_ROOT: /project
      DATABASE_URL: "${ownerUrl}"
      SUPATYPE_FUNCTIONS_ROOT: ${functionsDir}
      # Where \`push\` deploys hooks to (POST /projects/:ref/hooks/deploy): the worker's hooks root.
      SUPATYPE_HOOKS_ROOT: ${hooksDir}
      SUPATYPE_STATIC_ROOT: /project/${composeLiteral(staticDir.replace(/^\.\//, ""))}
      SUPATYPE_DEPLOYMENTS_DIR: /project/.supatype/deployments
      COMPOSE_PROJECT_NAME: ${composeProject}
      SUPATYPE_ENGINE_BIN: supatype-engine
      # Every request must present this, and only the server is given it. The functions worker runs
      # user code and is kept off this network (SC3); the secret stays as defence in depth.
      ${CONTROL_PLANE_SECRET_REQUIRED}
      # What the control plane presents to realtime's admin API for the Studio inspector.
      SUPATYPE_SERVICE_ROLE_KEY: \${SERVICE_ROLE_KEY:?SERVICE_ROLE_KEY is missing from .env}
      # The project server's base URL on the compose network. With the key above, finalize tells the
      # server a deploy built from a content rebuild is live, and the site rebuild routes proxy to it.
      SUPATYPE_SERVER_URL: http://server:9999
${realtimeControlPlaneEnv}${dbDependency}
  server:
    image: ${serverImage}
${serverUserLine(options?.serverUser)}${LOGGING}
    stop_grace_period: ${SERVER_STOP_GRACE_SECONDS}s
    # host.docker.internal is a Docker Desktop name. On Linux it does not resolve unless it is
    # mapped, so a project proxying the site or Studio to something on the host worked on macOS
    # and Windows and failed on Linux with nothing reaching the app. host-gateway is Docker's own
    # alias for the host, and needs 20.10, which this stack already requires.
    extra_hosts:
      - "host.docker.internal:host-gateway"
    # The server runs its migrations at boot on a connection of their own,
    # and that path does not wait out a database that is still in recovery:
    # it exits. Waiting for db to report healthy is not enough, because
    # Postgres says healthy before it will accept these connections, and
    # on a slow host the gap is wide enough to lose it for good. Bounded
    # rather than unlimited, so a real misconfiguration still stops and
    # stays visible instead of hiding in a crash loop.
${RESTART}
${gatewayNetworks}${serverPorts}    volumes:
      # The project is read-only: the server reads the schema, the manifest and the functions, and
      # has no business editing any of them.
${mounts.projectReadOnly}
      # .supatype is the exception, and only because one file in it is not project source.
      # api-config.json is the operator's runtime state: which tables have caching switched on,
      # the project TTL, max_rows. PATCH /admin/v1/config/rest writes it, which is what Studio's
      # cache panel and the CLI's cache commands call. Under the read-only mount alone that PATCH
      # fails with "read-only file system", so a cache a model declares can be read back as
      # declared and never actually switched on. A narrower bind than making the whole project
      # writable, because the rest of the tree keeps the guarantee.
${mounts.projectState}
${functionsBind}${keyspaceMount}    working_dir: /project
    environment:
      SUPATYPE_MODE: ${devLocal ? "dev" : "standalone"}
      SUPATYPE_MANIFEST_PATH: .supatype/manifest.json
      SUPATYPE_ADMIN_CONFIG_PATH: .supatype/admin-config.json
      SUPATYPE_API_CONFIG_PATH: .supatype/api-config.json
      SUPATYPE_POSTGREST_URL: http://postgrest:3000
      SUPATYPE_GRAPHQL_URL: http://postgrest:3000
      SUPATYPE_STORAGE_URL: http://storage:5000
      SUPATYPE_URL: ${publicApiUrl}
      SUPATYPE_ANON_KEY: \${ANON_KEY:-}
${publicEnvForCompose(config)}${serviceSwitchesForCompose(config)}      SUPATYPE_SERVICE_ROLE_KEY: \${SERVICE_ROLE_KEY:-}
      SUPATYPE_SQL_DATABASE_URL: "${ownerUrl}"
      # The SQL editor's own login, not a superuser. The owner URL above stays: the server falls
      # back to it and uses it for role membership.
      SUPATYPE_SQL_EDITOR_DATABASE_URL: "${sqlEditorUrl}"
      # The app MCP's transaction path logs in as supatype_mcp_data, a login that can become
      # authenticated and nothing else. Not authenticator, which PostgREST uses: it is also a member of
      # service_role, and the path runs project SQL that could switch to it. The same host and database
      # as PostgREST's, and the search path is the value PostgREST is given above, from the same
      # variable, so a statement sees what a REST request sees. Without them the path answers 503
      # tx_path_unavailable. Its pool is 4 connections.
      SUPATYPE_DATA_DATABASE_URL: "${mcpDataUrl}"
      SUPATYPE_DATA_EXTRA_SEARCH_PATH: "${postgrestSchemas.PGRST_DB_EXTRA_SEARCH_PATH}"
${serverDbConnectEnv(config, devLocal)}${kafka ? serverKafkaEnv(cwd) : ""}
      SUPATYPE_DENO_FUNCTIONS_DIR: ${functionsDir}
      SUPATYPE_FUNCTIONS_WORKER_URL: http://functions-worker:8001
      ${WORKER_SECRET_REQUIRED}
${realtimeServerEnv}
      SUPATYPE_CONTROL_PLANE_URL: http://control-plane:8080
      ${CONTROL_PLANE_SECRET_REQUIRED}
      SUPATYPE_VALKEY_ADDR: ${respHost}:6379
${keyspaceServerEnv(config, keyspacePasswordFile)}${appEnv}
      SUPATYPE_API_HOST: 0.0.0.0
      SUPATYPE_API_PORT: 9999
      SUPATYPE_API_EXTERNAL_URL: ${publicApiUrl}
      # Where the server sends a browser to approve an MCP client's sign-in. Studio serves the page
      # at this path, and an absolute address keeps it on the public host whatever the server's own.
      SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PATH: ${publicApiUrl}/studio/oauth/consent
      # The OAuth server is what an MCP client signs in through. Clients register themselves (RFC
      # 7591), so dynamic registration is on, and tokens are issued only for the project's own MCP
      # endpoints (Studio's /mcp and the app's /mcp/v1), which is what the mcp service checks the
      # audience against. Each resource has its own approval page, and the app's can refuse
      # self-registered clients (mcp.app.dynamicRegistration: false).
      SUPATYPE_OAUTH_SERVER_ENABLED: "true"
      SUPATYPE_OAUTH_SERVER_ALLOW_DYNAMIC_REGISTRATION: "true"
${mcpOauthServerEnv(config, publicApiUrl)}      # Those tokens name only the MCP, so the server admits one only on the MCP's own routes and
      # only on a call the mcp service proved with this key. Everywhere else it is refused.
      ${MCP_GATEWAY_KEY_REQUIRED}
      # The client address the per-client limits (verify, OTP, sign-up, recover, token refresh)
      # count against. Kong writes X-Real-IP from the connection and replaces any the client sent;
      # X-Forwarded-For would keep the client's own text at the front. Unset, no request through
      # Kong was ever counted. Behind another proxy, set the header that proxy writes in .env.
      SUPATYPE_RATE_LIMIT_HEADER: "\${SUPATYPE_RATE_LIMIT_HEADER:-X-Real-IP}"
      # Believed only on a request carrying it: Kong adds it, a client cannot (D14).
      ${forwardingSecretRequired("SUPATYPE_SECURITY_FORWARDING_SECRET")}
      # Browser origins allowed besides the site URL: api.corsOrigins, then whatever .env adds.
      # A list saved in Studio replaces both until it is reset. Dev mode allows every origin.
      SUPATYPE_CORS_ALLOW_ORIGINS: "${corsOriginsEnv(config)}"
      # Sites whose pages may show the served site in a frame, besides itself and Studio:
      # site.frameAncestors, then whatever .env adds. Dev mode lets any page frame it.
      SUPATYPE_SITE_FRAME_ANCESTORS: "${frameAncestorsEnv(config)}"
      SUPATYPE_DB_DRIVER: postgres
      SUPATYPE_DB_DATABASE_URL: "${authUrl}${authSearchPathSeparator}search_path=auth"
      SUPATYPE_SITE_URL: \${SITE_URL:-${composeSiteUrlFallback(config, siteUrlFallback)}}
      SUPATYPE_JWT_SECRET: \${JWT_SECRET:?JWT_SECRET is missing from .env}
      SUPATYPE_JWT_EXP: 3600
      SUPATYPE_JWT_AUD: authenticated
      SUPATYPE_JWT_DEFAULT_GROUP_NAME: authenticated
      SUPATYPE_JWT_ADMIN_ROLES: service_role,supatype_admin
      # auth.email.enabled and auth.email.enableConfirmations decide the fallbacks; a value in .env
      # wins. Unset, a standalone stack sends confirmation links and a dev one confirms at once.
      ${EMAIL_ENABLED_ENV}: \${${EMAIL_ENABLED_ENV}:-${configEmailEnabled(config)}}
      SUPATYPE_MAILER_AUTOCONFIRM: \${SUPATYPE_MAILER_AUTOCONFIRM:-${configMailerAutoconfirm(config, devLocal ? "dev" : "standalone")}}
      # Emailed links are SUPATYPE_API_EXTERNAL_URL plus these paths. The external URL is the
      # gateway's root, where / belongs to the app, so the server's default of /verify sent every
      # confirmation, magic-link and recovery link to a 404. The auth routes are under /auth/v1/.
${composeEnvLines(mailerUrlPathsEnv())}
      # email.provider and email.smtp are config, and nothing used to carry
      # them here: with no provider and no SMTP host the auth service falls
      # through to its noop client, so every message was dropped in silence and
      # a project asking for smtp got the same nothing as one asking for console.
      # The name really is MAILER_MAILER: the field is Mailer.MailerProvider.
      SUPATYPE_MAILER_MAILER_PROVIDER: \${SUPATYPE_MAILER_MAILER_PROVIDER:-console}
      SUPATYPE_SMTP_HOST: \${SUPATYPE_SMTP_HOST:-}
      # 587, not empty: this one is an int on the server, and compose
      # substitutes an unset variable as "", which fails to parse and takes
      # the whole service down on boot. 587 is the server's own default, so
      # leaving it unset now behaves exactly as it would with no value at all.
      SUPATYPE_SMTP_PORT: \${SUPATYPE_SMTP_PORT:-587}
      SUPATYPE_SMTP_USER: \${SUPATYPE_SMTP_USER:-}
      SUPATYPE_SMTP_PASS: ${composeSmtpPass(config)}
      SUPATYPE_SMTP_ADMIN_EMAIL: \${SUPATYPE_SMTP_ADMIN_EMAIL:-}
      SUPATYPE_SMTP_SENDER_NAME: \${SUPATYPE_SMTP_SENDER_NAME:-}
      SUPATYPE_MAILER_RECORD_EMAILS: \${SUPATYPE_MAILER_RECORD_EMAILS:-false}
      SUPATYPE_EMAILS_PER_HOUR: \${SUPATYPE_EMAILS_PER_HOUR:-100}
      # Resend's key and sender, and SES's sender, from .env. Without these the server had no way
      # to get them and a resend or ses provider fell back to the noop mailer.
${composeEnvLines(composeMailerPassthrough(config))}
      SUPATYPE_DISABLE_SIGNUP: \${DISABLE_SIGNUP:-${composeDisableSignupFallback(config)}}
${dbEncryptionEnv}
${config.auth?.anonymous?.enabled === undefined ? ANONYMOUS_SIGN_IN_FROM_ENV : ""}${composeAllowListLine(config)}${authProviderEnv}${authGroupsEnv}${samlEnv}${integrationEnv}
    depends_on:
${dbDependencyClause}${keyspaceInPg ? "" : "      valkey:\n        condition: service_started\n"}      postgrest:
        condition: service_started
      storage:
        condition: service_started
      # restart: an up that recreates the worker stops the server first, so the worker still answers
      # while the server drains. down and stop already take them in that order.
      functions-worker:
        condition: service_started
        restart: true
${realtimeDependency}      control-plane:
        condition: service_started

${mcpBlock}${objectStoreBlock}
  schema-engine:
    image: \${${ENGINE_SERVICE.imageVariable}:-${ENGINE_SERVICE.defaultImage}}
${LOGGING}
    profiles: ["tools"]
    entrypoint: ["${ENGINE_SERVICE.entrypoint}"]
    volumes:
${mounts.engineProject}
    working_dir: ${ENGINE_SERVICE.projectDir}
${dbDependency}${studioBlock}${valkeyBlock}${tlsHintComment}  kong:
    image: \${SUPATYPE_KONG_IMAGE:-${KONG_IMAGE}}
${SERVICE_DEFAULTS}
${gatewayNetworks}    # host.docker.internal is a Docker Desktop name. On Linux it does not resolve unless it is
    # mapped, so a project proxying the site or Studio to something on the host worked on macOS
    # and Windows and failed on Linux with nothing reaching the app. host-gateway is Docker's own
    # alias for the host, and needs 20.10, which this stack already requires.
    extra_hosts:
      - "host.docker.internal:host-gateway"
    environment:
      KONG_DATABASE: "off"
      KONG_DECLARATIVE_CONFIG: /etc/kong/kong.yml
      KONG_PROXY_ACCESS_LOG: /dev/stdout
      KONG_ADMIN_ACCESS_LOG: /dev/stdout
      KONG_PROXY_ERROR_LOG: /dev/stderr
      KONG_ADMIN_ERROR_LOG: /dev/stderr
      # Cookies are not scoped by port, so every project a developer runs on localhost shares one
      # cookie jar and every request through this gateway carries the lot, which overruns nginx's
      # default buffers and answers "Request header or cookie too large" about cookies belonging to
      # something else entirely.
      #
      # Kept equal to large_client_header_buffers in packages/studio/nginx.conf, where the reason
      # for the two numbers is written down. Both hops need it and they need the same value: this
      # one carries API calls, that one the page, and a request that clears one and fails the other
      # is worse to diagnose than one that fails outright.
      KONG_NGINX_HTTP_LARGE_CLIENT_HEADER_BUFFERS: "4 32k"
      # Kong's DNS TTLs are its defaults on purpose. Shortened, Kong dropped the hosts-file entry
      # for host.docker.internal after a few seconds and Studio's dev server became unreachable
      # (CE1). A recreated upstream is handled where the CLI recreates it: Kong is reloaded then
      # (runDockerCompose, EXT-N1).
      #
      # SRV is not looked up. Kong 3.6 asks for SRV records first, Docker's DNS never answers them,
      # and each nginx worker's first upstream lookup waited about 4 s for the timeout: the first
      # realtime subscribe often took that long. A records still come from the hosts file first, so
      # host.docker.internal above resolves as before.
      KONG_DNS_ORDER: "LAST,A,CNAME"
      # Read through Kong's env vault by the pre-function on every route to the server (kong-config.ts).
      ${forwardingSecretRequired()}
      KONG_PROXY_LISTEN: "${kongListen}"
${kongTlsEnv}    volumes:
${mounts.kong}
    ports:
${kongPorts}
    depends_on:
${kongDependsOn}${kongValkeyDepends}

${volumesBlock}
${networksBlock(functionsDb)}`
}

/** In-compose worker address: matches the `functions-worker` service this file always generates. */
const COMPOSE_FUNCTIONS_WORKER_URL = "http://functions-worker:8001"

function ensureComposeManifest(cwd: string, config: SupatypeProjectConfig): void {
  const manifestPath = join(cwd, ".supatype", "manifest.json")
  mkdirSync(dirname(manifestPath), { recursive: true })

  // The manifest is generated, not operator-authored, but `push` writes real values into it (the
  // schema, for one), so an existing file keeps every key but the routes below. Malformed, it is
  // left for the server to complain about rather than overwritten here.
  const fresh = existsSync(manifestPath) ? {} : { schema: "public", postgrest_url: "http://postgrest:3000" }
  switchServices(manifestPath, composeServiceSwitches(config), { ...fresh, ...composeServiceRoutes(config) }, { keepMalformed: true })
}

/**
 * Where the server finds each service of this stack, set on every render rather than only into a
 * new file. Native dev shares the manifest and records its own host ports for realtime, functions
 * and storage, so a project moved from native to Docker kept native's URLs and the server proxied
 * every subscription and every /storage/v1 call to a port nothing in the stack listened on (502).
 */
function composeServiceRoutes(config: SupatypeProjectConfig): Record<string, unknown> {
  return {
    // This file always generates a `storage` service, and native dev records its own storage
    // service on a host port.
    storage_url: "http://storage:5000",
    // Undefined drops the key: no realtime service is generated (composeServiceSwitches).
    realtime_url: realtimeEnabled(config) ? "http://realtime:4000" : undefined,
    functions_worker_url: COMPOSE_FUNCTIONS_WORKER_URL,
  }
}

/**
 * Which services of this stack are switched on, set on every render with its routes. An older
 * CLI's `functions_enabled: false` is put right by the same write.
 */
function composeServiceSwitches(config: SupatypeProjectConfig): ServiceSwitches {
  return {
    // The stack's storage is always on, its start value: native dev switches its own storage service
    // off and on, and a switch it left would switch off the stack's.
    storage: undefined,
    // Matches the compose file: a manifest advertising a service that was not generated is how
    // the server ends up proxying subscriptions to a host that does not resolve.
    realtime: realtimeEnabled(config),
    // True because this file *always* generates a `functions-worker` service and hands the server
    // `SUPATYPE_FUNCTIONS_WORKER_URL`. It said false, so the server answered 404 for every function
    // in a stack that was running a worker for them, provisioned, then switched off.
    functions: true,
  }
}

/**
 * `POSTGRES_USER`, when the bundled database is in use and it names a role the image cannot run as.
 *
 * The image's first start checks the cluster as {@link BUNDLED_DB_USER}, so any other superuser
 * leaves the db container exiting with "password authentication failed for user supatype_admin",
 * and `dev` waiting ninety seconds to report only that the database never became healthy. The CLI
 * writes this value itself, so a hand-written `.env` is how a project gets here (edge-kit's template
 * did). An external database is the operator's, with whatever user its URL names.
 *
 * Read from the shell first, then `.env`, which is the order Compose resolves it in. An empty value
 * is Compose's `${POSTGRES_USER:-supatype_admin}` default, not a different user.
 */
export function unsupportedBundledDbUser(
  cwd: string,
  config: SupatypeProjectConfig,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (usesExternalDatabase(config)) return undefined
  const user = (env["POSTGRES_USER"] ?? readEnvFile(cwd)["POSTGRES_USER"])?.trim()
  if (user === undefined || user === "" || user === BUNDLED_DB_USER) return undefined
  return user
}

function assertBundledDbUser(cwd: string, config: SupatypeProjectConfig): void {
  const user = unsupportedBundledDbUser(cwd, config)
  if (user === undefined) return
  fatalError(
    `POSTGRES_USER is "${user}", and the bundled Postgres runs as ${BUNDLED_DB_USER}`,
    [
      `The database image checks the cluster as ${BUNDLED_DB_USER} on first start, so with any other`,
      "user the db container exits before the stack can start.",
      `Set POSTGRES_USER=${BUNDLED_DB_USER} in .env, and the same user in DATABASE_URL.`,
      `Earlier CLIs did not check this. If this stack's data volume was created as "${user}", either`,
      `create the role in it first (as "${user}": CREATE ROLE ${BUNDLED_DB_USER} WITH SUPERUSER LOGIN`,
      "PASSWORD '<POSTGRES_PASSWORD>'), or start from an empty database with `supatype dev --reset-db`.",
      "To use a Postgres you run yourself, with its own user, set database.external.url instead.",
    ],
    { brand: { intro: "Self-host compose" } },
  )
}

/**
 * The config's external URL and `.env`'s `DATABASE_URL` must be the same string.
 *
 * The CLI resolves the URL from config; Compose substitutes `.env` at up-time. If the two disagree,
 * `push` migrates one database while the services serve another, which reads as data loss and
 * isn't. It also makes the generated auth DSN wrong, since whether to append `search_path` with
 * `?` or `&` is decided from the config URL's query string.
 */
function assertExternalUrlMatchesEnv(cwd: string, config: SupatypeProjectConfig): void {
  const configured = externalDatabaseUrl(config)
  if (configured === undefined) return

  const fromEnv = readEnvFile(cwd)["DATABASE_URL"]
  if (fromEnv === undefined) {
    // Nothing to disagree with. Compose's own `:?` guard reports this at up-time, and the operator
    // may be exporting the variable in their shell rather than keeping a file.
    return
  }
  if (fromEnv.trim() === configured) return

  fatalError(
    "DATABASE_URL in .env does not match database.external.url",
    [
      `.env:    ${fromEnv.trim()}`,
      `config:  ${configured}`,
      "",
      "The CLI connects using the config value and the stack connects using .env, so a push would",
      "land in one database while the services serve the other.",
      "Point the config at the same variable to keep them in step:",
      "  database: { external: { url: process.env.DATABASE_URL! } }",
    ],
    { brand: { intro: "Self-host compose" } },
  )
}

/**
 * A loopback host in the external URL cannot work from inside a container.
 *
 * `127.0.0.1` means "this container" to every service in the stack, so an external database on the
 * host machine is unreachable, while the *CLI* reaches it fine, because the CLI runs on the host.
 * That asymmetry is the trap: `supatype db check` passes, `push` applies the schema, and then
 * storage, realtime and the server all die with ECONNREFUSED against their own loopback. Found by
 * rehearsing exactly that.
 *
 * Refused rather than rewritten. The compose file interpolates one `${DATABASE_URL}` for every
 * service, so silently substituting a different host would mean the CLI and the stack no longer
 * agree about which database they are talking to, the thing every other check here exists to
 * prevent.
 */
export function loopbackExternalHost(config: SupatypeProjectConfig): string | undefined {
  const url = externalDatabaseUrl(config)
  if (url === undefined) return undefined

  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return undefined // Shape is validated at config load; nothing useful to add here.
  }
  // Node strips the brackets from an IPv6 hostname, and 127.0.0.0/8 is all loopback.
  const loopback =
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  return loopback ? host : undefined
}

function assertExternalUrlReachableFromContainers(config: SupatypeProjectConfig): void {
  const host = loopbackExternalHost(config)
  if (host === undefined) return

  fatalError(
    `database.external.url points at ${host}, which no container can reach`,
    [
      "Inside a container, localhost is that container, not the machine running Docker. Every",
      "service in the stack would fail to connect, while the CLI succeeds because it runs on the host.",
      "",
      "Use a host the containers can resolve:",
      "  host.docker.internal   (Docker Desktop on macOS and Windows)",
      "  172.17.0.1             (the docker0 bridge on Linux, or add an extra_hosts entry)",
      "  the database's LAN address or hostname",
      "",
      "The CLI reaches the same address, so one value keeps working for both.",
    ],
    { brand: { intro: "Self-host compose" } },
  )
}

/**
 * The tier to write into the compose file.
 *
 * Resolved here so every caller gets it, rather than threaded through four call sites that load the
 * schema a moment later anyway. A schema that fails to load falls back to the default list: compose
 * generation is the wrong place to report a syntax error, and `push`/`dev` do it properly seconds
 * later with the file and line.
 *
 * One resolution for every render: the caller's explicit tier, else the tier the stack's own
 * database recorded on its last push (see `recorded-field-masking-tier.ts`), else the prediction
 * from the image. The record wins because it is what the database has, not what its image
 * promised. An external database has no stack database to record one.
 */
function resolveFieldMaskingTier(
  cwd: string,
  config: SupatypeProjectConfig,
  options?: SelfHostComposeOptions,
): FieldMaskingTier | undefined {
  if (options?.fieldMaskingTier !== undefined) return options.fieldMaskingTier
  const recorded = usesExternalDatabase(config) ? undefined : readRecordedTier(cwd)
  return recorded ?? fieldMaskingTierFromProject(cwd, config)
}

/** The tier compose is written with when no caller names one, which is what PostgREST serves. */
export function composeFieldMaskingTier(
  cwd: string,
  config: SupatypeProjectConfig,
): FieldMaskingTier | undefined {
  return resolveFieldMaskingTier(cwd, config)
}

/** Which messaging kinds the schema declares, the caller's word taken over a read of the schema. */
function resolveMessaging(cwd: string, config: SupatypeProjectConfig, options?: SelfHostComposeOptions): ProjectMessaging {
  const { topics, queues } = options ?? {}
  if (topics !== undefined && queues !== undefined) return { topics, queues }
  const declared = projectMessaging(cwd, config)
  return { topics: topics ?? declared.topics, queues: queues ?? declared.queues }
}

/**
 * Whether this project has a versioned model, unless the caller already knows.
 *
 * Same seam as the tier above, and the same reason: the renderer does not load the schema, so a
 * caller that has can say, and `writeSelfHostCompose` answers for the callers that have not.
 */
function resolveDrafts(
  cwd: string,
  config: SupatypeProjectConfig,
  options?: SelfHostComposeOptions,
): boolean {
  if (options?.drafts !== undefined) return options.drafts
  return projectHasVersionedModels(cwd, config)
}

/**
 * The host file holding the keyspace password when the project names one (R2-S16), checked before
 * anything is written: both forms set, a file that is missing or empty, or a file beside HTTPS
 * (whose Kong cannot read one) stop here with what to change, rather than in a container later.
 */
function composeKeyspacePasswordFile(
  cwd: string,
  config: SupatypeProjectConfig,
  options: SelfHostComposeOptions | undefined,
): string | undefined {
  const use = { required: keyspacePasswordRequired(config), tls: selfHostTlsEnabled(config, options?.devLocal === true) }
  return checkedKeyspacePasswordFile(cwd, use, { brand: { intro: "Self-host compose" } })?.path
}

/**
 * The server image compose runs in place of the release's, or "" for none. Compose takes each variable
 * from the shell before `.env`, and SUPATYPE_AUTH_IMAGE, the older name, when the other is empty. A
 * pinned version is written to `.env` as SUPATYPE_SERVER_IMAGE, so then only the shell's beats it.
 */
function serverImageOverride(cwd: string, config: SupatypeProjectConfig): string {
  const fromShell = process.env["SUPATYPE_SERVER_IMAGE"] ?? ""
  if (fromShell !== "" || pinnedServerVersion(config) !== undefined) return fromShell
  const named = (key: string): string => process.env[key] ?? readEnvValue(cwd, key, "")
  return named("SUPATYPE_SERVER_IMAGE") || named("SUPATYPE_AUTH_IMAGE")
}

export function writeSelfHostCompose(
  cwd: string,
  config: SupatypeProjectConfig,
  options?: SelfHostComposeOptions,
): SelfHostComposePaths {
  // No URL-unsafe password check here: `supatype update` and the dev watcher write this file too,
  // and start nothing. up, render, restart and dev refuse before they start. push, diff and dev's
  // recovery only start the database, so they warn (startComposeDatabase in dev-compose.ts).
  assertExternalUrlMatchesEnv(cwd, config)
  assertBundledDbUser(cwd, config)
  const keyspacePasswordFile = composeKeyspacePasswordFile(cwd, config, options)
  const tier = resolveFieldMaskingTier(cwd, config, options)
  const serverUser = options?.serverUser ?? hostServerUser()
  const resolved: SelfHostComposeOptions = {
    ...options,
    ...(tier !== undefined && { fieldMaskingTier: tier }),
    ...(keyspacePasswordFile !== undefined && { keyspacePasswordFile }),
    drafts: resolveDrafts(cwd, config, options),
    ...resolveMessaging(cwd, config, options),
    ...(serverUser !== undefined && { serverUser }),
    functionsDatabase:
      options?.functionsDatabase ?? namesComposeDatabase(readEnvValue(cwd, "SUPATYPE_FUNCTIONS_DB_URL", "")),
  }
  assertExternalUrlReachableFromContainers(config)
  assertServerSignsWorkerCalls(config, serverImageOverride(cwd, config))
  const paths = selfHostComposePaths(cwd)
  mkdirSync(paths.dir, { recursive: true })
  // Before the file that requires it is written, so no stack is ever rendered without one.
  ensureControlPlaneSecret(cwd)
  ensureForwardingSecret(cwd)
  ensureWorkerSecret(cwd)
  ensureMcpGatewayKey(cwd)
  ensureDbEncryptionKey(cwd)
  ensureMcpDataPassword(cwd)
  // The keyspace password the same way, where the keyspace requires one (N-RB2) and the project
  // keeps it in .env. An existing project gets one on its next dev or up, and compose recreates db
  // and server with it.
  if (keyspacePasswordRequired(config) && keyspacePasswordFile === undefined) ensureKeyspacePassword(cwd)
  // The SAML signing key too, once SAML is on: the file requires it, and it must never change.
  ensureSamlPrivateKey(cwd, config)
  // The Kafka listener's certificate, once a topic is declared: the file mounts it.
  if (composeOpensKafka(config, cwd, resolved.topics === true)) ensureKafkaTls(cwd, config.project.name)
  // No hooks/ here: the worker mounts the whole project and treats a missing root as nothing to
  // serve. The functions directory is made below, for the server's bind; it stays empty, and an
  // empty one is not scaffolded into (refreshFunctionsContext), so a project with no functions
  // still gets no function types.
  ensureComposeManifest(cwd, config)
  giveServerStateToImageUser(cwd)
  const rendered = renderSelfHostCompose(config, cwd, resolved)
  // The server binds the functions directory writable, and a bind whose host path is missing is
  // refused when the stack starts. Created only after the render, which refuses a path outside the
  // project; and not when the directory is the project root, which is there already.
  mkdirSync(preferredFunctionsPathFromProject(config, cwd), { recursive: true })
  writeFileSync(paths.composePath, rendered, "utf8")
  // The object store's login, from the same `.env` values the compose file reads, generated first
  // when the project has none.
  // Not for a stack on the project's own bucket, which runs no object store.
  if (!keepsFilesInOwnBucket(config, options?.devLocal === true)) {
    writeFileSync(paths.s3ConfigPath, renderSeaweedIdentities(ensureObjectStoreCredentials(cwd)), "utf8")
  }
  const studioHostDev = options?.devLocal === true && hasStudioOverride(config)
  const tlsEnabled = selfHostTlsEnabled(config, options?.devLocal === true)
  const domain = config.server.domain?.trim()
  const acmeEmail = config.server.tls?.email?.trim()
  writeFileSync(
    paths.kongPath,
    buildKongDeclarative({
      unifiedGateway: true,
      ...(studioHostDev && {
        studioServiceUrl: COMPOSE_STUDIO_HOST_URL,
        studioStripPath: false,
      }),
      // Kong stores its certificates wherever the RESP server is. With
      // pg_keyspace that is the database container, and they are durable
      // there because the keyspace defaults to durable and nothing names
      // Kong's keys as an exception.
      ...(tlsEnabled && domain && acmeEmail
        ? {
            acme: {
              email: acmeEmail,
              domain,
              redisHost: keyspaceInPostgres(config) ? "db" : "valkey",
              redisAuth: keyspacePasswordRequired(config),
            },
          }
        : {}),
    }),
    "utf8",
  )
  return paths
}

export interface RunDockerComposeOptions {
  /** Suppress docker compose progress UI (container status lines). */
  quiet?: boolean
  /** Logo + Clack intro when Docker preflight fails (TTY). */
  brand?: DockerBrandOptions
  /**
   * Run compose without first asking whether the daemon is up. For stopping a stack that was just
   * running, where the answer is already known: a Docker busy enough to be slow with `docker info`
   * made the question say the daemon was down and exit before `down` ran (issue 33). Compose still
   * reports its own failure if Docker really is gone.
   */
  skipDaemonProbe?: boolean
}

/**
 * What the last compose run that captured its output said when it failed, and the cause recognised,
 * or nothing. Each run starts it afresh. Said again in the fatal message: under dev's dashboard it
 * was printed only into the pane, which froze cut at the window's width, and the screen left after
 * the dashboard said only "docker compose failed" (0.9.2 round 2, R2-S10).
 */
let lastComposeFailure: string[] = []

/** Exit with a friendly compose failure message, carrying the reason the failed run gave. */
export function exitComposeFailed(
  status: number,
  context: string,
  brand?: DockerBrandOptions,
): never {
  fatalError(
    `docker compose failed (exit ${status}).`,
    [...lastComposeFailure, context, "Check logs: supatype self-host compose logs"],
    { ...(brand !== undefined && { brand }), exitCode: status === 0 ? 1 : status },
  )
}

/** The `docker` arguments for `docker compose <args>` on one project's file. */
function composeInvocation(composePath: string, args: readonly string[], projectRoot: string, composeProject: string | undefined, quiet: boolean): string[] {
  const envFile = resolve(projectRoot, ".env")
  const composeArgs = ["compose", ...(quiet ? ["--progress", "quiet"] : [])]
  // Per-project name isolates containers/volumes/network so multiple Supatype
  // projects on one machine never share a database (default would be the
  // ".supatype/self-host" dir name, identical for every project).
  if (composeProject) composeArgs.push("-p", composeProject)
  // Resolve ${VAR} in compose.yml from the project root .env (not .supatype/self-host/).
  composeArgs.push("--project-directory", projectRoot, "-f", composePath)
  if (existsSync(envFile)) composeArgs.push("--env-file", envFile)
  return [...composeArgs, ...args]
}

/**
 * `docker compose <args>`, synchronously. Its many callers are synchronous, and so are the exit
 * paths that stop a stack. No limit: `up`, `pull` and `build` wait on registries and builds a
 * person watches and can stop, and a quiet run here is one of those too (docker-exec.ts).
 */
export function runDockerCompose(
  composePath: string,
  args: string[],
  projectRoot: string = process.cwd(),
  composeProject?: string,
  options?: RunDockerComposeOptions,
): number {
  if (options?.skipDaemonProbe !== true) requireDockerDaemon(options?.brand !== undefined ? { brand: options.brand } : undefined)
  lastComposeFailure = []
  // Inside a command's flow, docker's output is captured and its stdout logged there. Written
  // straight to the terminal, it landed in the frame the flow redraws, and every line above it
  // came out twice.
  const inFlow = getActiveFlowApi() !== null
  const quiet = options?.quiet === true || inFlow
  const runCompose = () =>
    askDockerSync(composeInvocation(composePath, args, projectRoot, composeProject, quiet), {
      stdio: quiet ? "pipe" : "inherit",
      cwd: projectRoot,
      env: composeProcessEnv(projectRoot, quiet),
      timeoutMs: NO_DOCKER_LIMIT,
    })
  // Whatever `up` created or recreated keeps its name but not its address, and a Kong that was
  // already running would go on sending to the old one (EXT-N1), so that Kong is reloaded.
  const result =
    args[0] === "up" && composeProject !== undefined
      ? upKeepingKongCurrent(projectRoot, { project: composeProject, composePath }, runCompose)
      : runCompose()
  if (result.status !== 0) reportComposeFailure(args, quiet ? capturedComposeOutput(result) : null)
  // The flow's log takes the text a line at a time, blank lines dropped.
  else if (inFlow && options?.quiet !== true) plain(result.stdout.replace(/\r/g, "").trimEnd())
  return result.status ?? 1
}

/**
 * {@link runDockerCompose} quietly and without blocking: while `up` pulls images and starts the
 * stack, which can take minutes, `supatype dev`'s dashboard keeps drawing and its spinner keeps
 * turning. The synchronous run froze the screen for all of it.
 */
export async function runDockerComposeQuietly(
  composePath: string,
  args: string[],
  projectRoot: string,
  composeProject: string,
  brand?: DockerBrandOptions,
): Promise<number> {
  const run = quietComposeRun(composePath, args, projectRoot, composeProject, brand)
  composeInFlight.add(run)
  try {
    return await run
  } finally {
    composeInFlight.delete(run)
  }
}

/**
 * Quiet compose runs still going. A Ctrl+C can reach dev while one runs, now that it does not block,
 * and a `down` that finished before an `up` still starting would leave the stack running after
 * dev said it had stopped it. A shutdown waits for these first ({@link settleComposeRuns}).
 */
const composeInFlight = new Set<Promise<number>>()

/** Resolves once every quiet compose run under way has ended, however it ended. */
export async function settleComposeRuns(): Promise<void> {
  await Promise.allSettled([...composeInFlight])
}

async function quietComposeRun(
  composePath: string,
  args: string[],
  projectRoot: string,
  composeProject: string,
  brand?: DockerBrandOptions,
): Promise<number> {
  await requireDockerDaemonAsync(brand !== undefined ? { brand } : undefined)
  lastComposeFailure = []
  const runCompose = () => askDockerCompose(composePath, args, projectRoot, composeProject, NO_DOCKER_LIMIT)
  // As in runDockerCompose: a Kong already running is reloaded when `up` moved what it routes to.
  const result =
    args[0] === "up"
      ? await upKeepingKongCurrentAsync(projectRoot, { project: composeProject, composePath }, runCompose)
      : await runCompose()
  if (result.status !== 0) reportComposeFailure(args, capturedComposeOutput(result))
  return result.status ?? 1
}

/** `docker compose <args>` quietly and asynchronously, within `timeoutMs`: for calls run side by side. */
export function askDockerCompose(
  composePath: string,
  args: readonly string[],
  projectRoot: string,
  composeProject: string,
  timeoutMs: DockerLimit,
): Promise<DockerAnswer> {
  const call = { cwd: projectRoot, env: composeProcessEnv(projectRoot, true), timeoutMs }
  return askDocker(composeInvocation(composePath, args, projectRoot, composeProject, true), call)
}

/** compose's closing line for an image it could not pull. */
const DAEMON_PULL_ERROR = /^Error response from daemon: /

/**
 * compose's own line for one image's pull that failed, or that it stopped when another failed:
 * ` Image <ref> Error <why>` and ` Image <ref> Interrupted` (Compose v5), or the same with a status
 * mark and the service name before it (older Compose v2).
 */
const IMAGE_PULL_FAILED = /^\s*(?:\S\s+)?(?:Image\s+)?\S+\s+(?:Error|Interrupted)(?:\s|$)/

/**
 * Whether a line compose's pull writes is shown: its progress, but not its closing daemon errors,
 * its per-image errors or the pulls it interrupted. Each image whose pull did not finish is pulled
 * again on its own (compose-image-pull.ts), which says why when it fails, and one kept from this
 * machine is no failure; compose printed its errors for an image `update` then said it kept (local
 * test rounds 4 and 7).
 */
export function shownPullLine(line: string): boolean {
  return !DAEMON_PULL_ERROR.test(line) && !IMAGE_PULL_FAILED.test(line)
}

/** `docker compose pull` for the project, its progress shown as it runs ({@link shownPullLine}); its exit status. */
export function pullComposeImages(
  composePath: string,
  projectRoot: string,
  composeProject: string,
  report?: DockerReportOptions,
): Promise<number> {
  requireDockerDaemon(report)
  const child = spawnDocker(composeInvocation(composePath, ["pull"], projectRoot, composeProject, false), {
    cwd: projectRoot,
    env: composeProcessEnv(projectRoot, false),
    stdio: ["ignore", "inherit", "pipe"],
    windowsHide: true,
  })
  if (child.stderr !== null) {
    createInterface({ input: child.stderr }).on("line", (line) => {
      if (shownPullLine(line)) process.stderr.write(`${line}\n`)
    })
  }
  return new Promise((resolve) => {
    child.on("error", () => resolve(1))
    child.on("close", (code) => resolve(code ?? 1))
  })
}

/** The environment compose runs with: the CLI's, less the shell's keys `.env` overrides. */
function composeProcessEnv(projectRoot: string, quiet: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(quiet && { COMPOSE_PROGRESS: "quiet" }) }
  const fromFile = readEnvFile(projectRoot)
  for (const name of ENV_FILE_OVER_SHELL) {
    if (envFileOverridesShell(fromFile, name, env[name])) delete env[name]
  }
  return env
}

/** What a quiet compose run printed, from the streams the CLI captured. */
function capturedComposeOutput(result: { stdout?: unknown; stderr?: unknown }): string {
  return [result.stderr, result.stdout]
    .filter((s): s is string => typeof s === "string" && s.trim() !== "")
    .join("\n")
    .trim()
}

/**
 * Say what a failed compose run printed, when the CLI captured it, and any cause it recognises,
 * and keep it for {@link exitComposeFailed}. `captured` is null when the output already went to the
 * terminal, which then keeps it too.
 */
function reportComposeFailure(args: readonly string[], captured: string | null): void {
  const hints = args[0] === "up" ? addressPoolExhaustionHint(captured) : []
  const lines = [...(captured ? [`docker compose: ${captured}`] : []), ...hints]
  for (const line of lines) console.error(`[supatype] ${line}`)
  if (captured !== null) lastComposeFailure = lines
}

/** Compose project name for a Supatype project, isolates docker state per project. */
export function composeProjectName(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
  return `supatype-${slug || "project"}`
}

/**
 * The volumes Docker still holds for the compose project `composeProject`, by compose's own label;
 * none when Docker cannot say. `down --volumes` removes only those the compose file declares now,
 * so one a service left the file with (SeaweedFS's, after a switch to S3) is still here.
 */
export function composeProjectVolumes(composeProject: string): string[] {
  const listed = askDockerSync(["volume", "ls", "-q", "--filter", `label=com.docker.compose.project=${composeProject}`], {
    timeoutMs: DOCKER_QUERY_TIMEOUT_MS,
  })
  if (listed.status !== 0) return []
  return listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "")
}
