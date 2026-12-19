import { s3Settings } from "./s3-settings.js"

/** Read an env var, falling back to a default. Throws if required and missing. */
function env(key: string, fallback?: string): string {
  const val = process.env[key]
  if (val !== undefined) return val
  if (fallback !== undefined) return fallback
  throw new Error(`Missing required environment variable: ${key}`)
}

const PROJECT_TIERS = ["free", "pro", "team", "enterprise"] as const

/**
 * `PROJECT_TIER`, refused at start when it is not a tier. A misspelt one used to be read as a tier
 * with no limits: no entry in the per-tier tables, so no quota at all.
 */
function projectTier(): (typeof PROJECT_TIERS)[number] {
  const raw = env("PROJECT_TIER", "free")
  const tier = PROJECT_TIERS.find((known) => known === raw)
  if (tier === undefined) throw new Error(`PROJECT_TIER must be one of ${PROJECT_TIERS.join(", ")}, got "${raw}"`)
  return tier
}

/**
 * A byte limit read from the environment, refused at start when it is not a whole number. -1 is
 * unlimited. Unset is `undefined`, so the limit falls to the tier's own: a deployment that sets
 * nothing gets its tier's limits, and one that sets -1 gets none.
 */
function byteLimit(key: string): number | undefined {
  const raw = process.env[key]
  if (raw === undefined) return undefined
  const bytes = Number(raw)
  if (raw.trim() === "" || !Number.isInteger(bytes) || bytes < -1) {
    throw new Error(`${key} must be a whole number of bytes, or -1 for unlimited, got "${raw}"`)
  }
  return bytes
}

const STORAGE_BACKENDS = ["s3", "file"] as const

/**
 * Where object bytes live: `s3` (the default, any S3-compatible store) or `file` (a directory on
 * local disk, for native `supatype dev` and single-box self-host). Refused at start when neither.
 */
function storageBackend(): (typeof STORAGE_BACKENDS)[number] {
  const raw = env("STORAGE_BACKEND", "s3")
  const backend = STORAGE_BACKENDS.find((known) => known === raw)
  if (backend === undefined) throw new Error(`STORAGE_BACKEND must be one of ${STORAGE_BACKENDS.join(", ")}, got "${raw}"`)
  return backend
}

/** The directory the file backend keeps objects in; required, and only read, with that backend. */
function storageFilePath(backend: (typeof STORAGE_BACKENDS)[number]): string {
  if (backend !== "file") return ""
  const path = env("STORAGE_FILE_PATH", "").trim()
  if (path === "") throw new Error("STORAGE_FILE_PATH is required when STORAGE_BACKEND is file")
  return path
}

const backend = storageBackend()

export const config = {
  /** Where object bytes live; bucket and object metadata is in Postgres either way. */
  storageBackend: backend,

  /** The file backend's root directory, "" for S3. */
  storageFilePath: storageFilePath(backend),

  /** Postgres connection string for the storage metadata tables. */
  databaseUrl: env(
    "DATABASE_URL",
    "postgresql://supatype_admin:postgres@localhost:5432/postgres",
  ),

  /**
   * JWT secret shared with the auth service and Kong.
   *
   * **No fallback, deliberately.** This validates every caller's token, and the value it used
   * to default to is published in this repository, so a deployment that forgot to set
   * JWT_SECRET accepted tokens anyone could mint, and looked healthy doing it. Refusing to
   * start is the only safe reading of a missing signing secret.
   */
  jwtSecret: env("JWT_SECRET"),

  /**
   * The secret JWT_SECRET replaced, "<unix expiry>:<secret>" (jwt-secrets.ts): a token signed with it
   * verifies until the expiry. Never signs. Empty outside a rotation window.
   */
  jwtSecretPrevious: env("JWT_SECRET_PREVIOUS", ""),

  /**
   * How the service reaches S3: one S3 bucket holding every Supatype bucket as a key prefix when
   * S3_BUCKET is set, else an S3 bucket per Supatype bucket (s3-settings.ts says what each reads).
   */
  s3: s3Settings(backend === "s3"),

  /** Per-file ceiling (bytes) when the tier sets none (default 50 MB). -1 = unlimited. */
  maxUploadSize: byteLimit("MAX_UPLOAD_SIZE") ?? 50 * 1024 * 1024,

  /** Transform cache TTL in seconds (default 1 hour). */
  transformCacheTtl: parseInt(env("TRANSFORM_CACHE_TTL", "3600"), 10),

  /** Project tier: injected at deploy time for per-file and quota enforcement. */
  projectTier: projectTier(),

  /** Per-file upload limit (bytes). Unset = the tier's. -1 = none, leaving maxUploadSize. */
  tierMaxUploadSize: byteLimit("TIER_MAX_UPLOAD_SIZE"),

  /** Total storage quota for this project (bytes). Unset = the tier's. -1 = unlimited. */
  storageQuota: byteLimit("STORAGE_QUOTA"),

  /** HMAC secret for pre-signed URL tokens. Falls back to the JWT secret, which is required. */
  signedUrlSecret: env("SIGNED_URL_SECRET", env("JWT_SECRET")),

  /**
   * The previous secret a signed URL still verifies under: only while the URL secret is the JWT secret.
   * An explicit SIGNED_URL_SECRET does not rotate with it.
   */
  signedUrlSecretPrevious: process.env["SIGNED_URL_SECRET"] ? "" : env("JWT_SECRET_PREVIOUS", ""),

  /** Default pre-signed URL expiry in seconds. */
  defaultSignedUrlExpiry: parseInt(env("DEFAULT_SIGNED_URL_EXPIRY", "3600"), 10),

  /** Maximum pre-signed URL expiry in seconds (7 days). */
  maxSignedUrlExpiry: parseInt(env("MAX_SIGNED_URL_EXPIRY", "604800"), 10),
} as const
