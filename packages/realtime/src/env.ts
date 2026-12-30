/**
 * How much the service says. `info` (the default) logs what an operator should act on; `debug` adds
 * one line per change withheld from a subscriber by its access rules, which on a busy table is a
 * line per event per subscriber.
 */
export type LogLevel = "debug" | "info"

/** `REALTIME_LOG_LEVEL`, case and surrounding space ignored. Anything else stops the service. */
export function parseLogLevel(raw: string | undefined): LogLevel {
  const value = (raw ?? "").trim().toLowerCase()
  if (value === "" || value === "info") return "info"
  if (value === "debug") return "debug"
  throw new Error(`REALTIME_LOG_LEVEL must be "debug" or "info", got "${raw}"`)
}

/** `SCHEMA_FILTER_MODE`: unset is `developer_only`, and anything but the two modes stops the service. */
export function parseSchemaFilterMode(raw: string | undefined): "all" | "developer_only" {
  const value = (raw ?? "").trim()
  if (value === "" || value === "developer_only") return "developer_only"
  if (value === "all") return "all"
  throw new Error(`SCHEMA_FILTER_MODE must be "all" or "developer_only", got "${raw}"`)
}

/**
 * `REALTIME_CHANNELS`: unset is no opinion. `declared` makes a channel nothing declares refuse
 * broadcast and presence. `open` is accepted and means nothing more than unset: the project's own
 * setting (`realtime.channels` in its config, carried into the database by a push) can only be
 * tightened from here, never loosened, so this can never reopen what the schema closed.
 */
export function parseChannelsMode(raw: string | undefined): "open" | "declared" | undefined {
  const value = (raw ?? "").trim().toLowerCase()
  if (value === "") return undefined
  if (value === "open" || value === "declared") return value
  throw new Error(`REALTIME_CHANNELS must be "open" or "declared", got "${raw}"`)
}

/** How often every held channel is judged again when nothing prompted it: five minutes. */
export const DEFAULT_CHANNEL_RECHECK_SECONDS = 300

/**
 * An optional whole-number setting: unset or empty is `null`, anything else must be a positive
 * integer. A typo stops the service rather than silently meaning "none".
 */
export function parseOptionalPositiveInt(name: string, raw: string | undefined): number | null {
  const value = (raw ?? "").trim()
  if (value === "") return null
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive whole number, got "${raw}"`)
  }
  return parsed
}

/** Environment configuration for the realtime service. */
export interface RealtimeEnv {
  port: number
  /**
   * `REALTIME_HOST`: the address the service and its admin API listen on. Unset means every address,
   * which is right in its container; native dev names 127.0.0.1, as it does for every other service.
   */
  host?: string | undefined
  /**
   * `ADMIN_PORT`: the port of the internal admin API the Studio inspector reads through the control
   * plane. Unset means no admin listener at all. It is its own listener, never a path on `port`,
   * because the gateway proxies every path under `/realtime/v1` to `port`.
   */
  adminPort?: number | null | undefined
  /**
   * `CONNECTION_LIMIT`: the most sockets a single-tenant instance accepts; the next is closed with
   * 4429. Unset means none, which is self-host's default. Multi-tenant mode uses
   * {@link connectionLimits} by tier instead.
   */
  connectionLimit?: number | null | undefined
  databaseUrl: string
  jwtSecret: string
  /** The secret `jwtSecret` replaced, "<unix expiry>:<secret>" (jwt-secrets.ts). Verifies until the expiry; never signs. */
  jwtSecretPrevious?: string | undefined
  slotName: string
  /**
   * Publication name, currently read by nothing.
   *
   * `wal2json` decodes from the *slot*; publications are a `pgoutput` concept. The value is kept so a
   * future pgoutput decoder has somewhere to look, and its default matches the empty publication
   * `supatype/postgres` actually creates: it used to default to `supatype_realtime_pub`, a third
   * name that existed nowhere, which is how a decoder would have been written against a publication
   * that was never there.
   */
  publicationName: string
  replicationPollInterval: number
  secureChannels: boolean
  /** `REALTIME_LOG_LEVEL`: see {@link LogLevel}. */
  logLevel: LogLevel
  /** `REALTIME_CHANNELS`: see {@link parseChannelsMode}. Absent means the database decides. */
  channels?: "open" | "declared" | undefined
  /**
   * `REALTIME_CHANNEL_RECHECK_S`: how often every held channel is judged again as a backstop to the
   * re-checks a new token and a change to a table a rule reads already cause. Absent means
   * {@link DEFAULT_CHANNEL_RECHECK_SECONDS}.
   */
  channelRecheckSeconds?: number | undefined
  /**
   * `REALTIME_SESSION_CHECK_S`: how often the sessions of open sockets are checked, so a sign-out
   * closes them. Absent means `DEFAULT_SESSION_CHECK_SECONDS`. Unused on a shared instance.
   */
  sessionCheckSeconds?: number | undefined

  // ─── Multi-tenant (cloud mode) ────────────────────────────────────
  /** When true, this instance serves multiple projects on a shared Postgres. */
  multiTenant: boolean
  /**
   * URL of the control plane's routing table API.
   * Used to look up per-project JWT secrets and tier info.
   */
  routingTableUrl?: string | undefined
  /** How often to refresh the routing table cache (ms). */
  routingTableRefreshMs: number
  /**
   * If set, only changes from schemas matching a project ref are forwarded.
   * Internal schemas ({ref}_auth, {ref}_internal) are always filtered out.
   */
  schemaFilterMode: "all" | "developer_only"
  /** Per-tier connection limits. */
  connectionLimits: Record<string, number>
}

export function loadEnv(): RealtimeEnv {
  const databaseUrl = process.env["DATABASE_URL"]
  if (!databaseUrl) throw new Error("DATABASE_URL is required")

  const jwtSecret = process.env["JWT_SECRET"]
  if (!jwtSecret) throw new Error("JWT_SECRET is required")

  return {
    port: Number(process.env["PORT"] ?? "4000"),
    host: process.env["REALTIME_HOST"]?.trim() || undefined,
    adminPort: parseOptionalPositiveInt("ADMIN_PORT", process.env["ADMIN_PORT"]),
    connectionLimit: parseOptionalPositiveInt("CONNECTION_LIMIT", process.env["CONNECTION_LIMIT"]),
    databaseUrl,
    jwtSecret,
    jwtSecretPrevious: process.env["JWT_SECRET_PREVIOUS"],
    slotName: process.env["SLOT_NAME"] ?? "supatype_realtime",
    publicationName: process.env["PUBLICATION_NAME"] ?? "supatype_realtime",
    replicationPollInterval: Number(process.env["REPLICATION_POLL_INTERVAL"] ?? "100"),
    secureChannels: process.env["SECURE_CHANNELS"] !== "false",
    logLevel: parseLogLevel(process.env["REALTIME_LOG_LEVEL"]),
    channels: parseChannelsMode(process.env["REALTIME_CHANNELS"]),
    channelRecheckSeconds:
      parseOptionalPositiveInt("REALTIME_CHANNEL_RECHECK_S", process.env["REALTIME_CHANNEL_RECHECK_S"]) ?? undefined,
    sessionCheckSeconds:
      parseOptionalPositiveInt("REALTIME_SESSION_CHECK_S", process.env["REALTIME_SESSION_CHECK_S"]) ?? undefined,

    // Multi-tenant settings
    multiTenant: process.env["MULTI_TENANT"] === "true",
    routingTableUrl: process.env["ROUTING_TABLE_URL"],
    routingTableRefreshMs: Number(process.env["ROUTING_TABLE_REFRESH_MS"] ?? "60000"),
    schemaFilterMode: parseSchemaFilterMode(process.env["SCHEMA_FILTER_MODE"]),
    connectionLimits: {
      free: Number(process.env["FREE_CONNECTION_LIMIT"] ?? "50"),
      pro: Number(process.env["PRO_CONNECTION_LIMIT"] ?? "500"),
      team: Number(process.env["TEAM_CONNECTION_LIMIT"] ?? "5000"),
      enterprise: Number(process.env["ENTERPRISE_CONNECTION_LIMIT"] ?? "50000"),
    },
  }
}
