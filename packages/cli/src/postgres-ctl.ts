/**
 * postgres-ctl: wrappers around pg_ctl, initdb, and pg_isready for managing
 * a native Postgres installation.
 */

import { setTimeout as sleep } from "node:timers/promises"
import { spawnSync, type SpawnSyncOptions } from "node:child_process"
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir, userInfo } from "node:os"
import { dirname, join, resolve as resolvePath } from "node:path"
import { pidAlive } from "./parent-watch.js"
import { ensureSuperuserPeerLogin } from "./native-peer-login.js"

export interface PgOptions {
  /** Absolute path to the directory containing pg_ctl, initdb, psql, etc. */
  pgBinDir: string
  /** Absolute path to the Postgres data directory (PGDATA). */
  dataDir: string
  /** Port Postgres should listen on. */
  port: number
  /** Path to write the postgres log file. */
  logPath?: string
  /**
   * Port for the RESP keyspace, when the native install carries pg_keyspace.
   *
   * Absent means do not serve RESP at all: `supatype dev` then starts the
   * Valkey sidecar instead, as it always has.
   */
  keyspacePort?: number
  /** Database durable keys are written to. Ignored while everything is ephemeral. */
  keyspaceDatabase?: string
  /**
   * The file the keyspace reads the `supatype` user's password from (`pg_keyspace.password_file`),
   * which native dev writes before the start (native-keyspace.ts). Only the path is a setting.
   */
  keyspacePasswordFile?: string
  /** The project's database, where pg_cron and pg_net run their jobs. */
  database?: string
  /**
   * The PostgreSQL major reported by the binaries in pgBinDir. Queried with pgBuild when omitted.
   * Settings that only exist on newer majors, such as the PostgreSQL 18 output plugin allowlist,
   * need the build's own major rather than the release's default: an overrides.postgres_dir
   * points at whatever binaries the developer built.
   */
  pgMajor?: number | null
}

/** What the server's settings are decided from: the install, the keyspace and the database. */
type PgSettingsOptions = Pick<PgOptions, "pgBinDir" | "keyspacePort" | "keyspaceDatabase" | "keyspacePasswordFile" | "database" | "pgMajor">

/**
 * Native Postgres bundles are built with prefix /usr/local/supatype-pg; dyld/ld
 * must load libpq and friends from the extracted lib/ next to bin/.
 */
export function pgSpawnEnv(
  pgBinDir: string,
  platform: NodeJS.Platform = process.platform,
  base: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
  const libDir = join(dirname(pgBinDir), "lib")
  const env = { ...base }
  if (platform === "darwin") {
    const prev = env.DYLD_LIBRARY_PATH ?? ""
    env.DYLD_LIBRARY_PATH = prev ? `${libDir}:${prev}` : libDir
  } else if (platform === "linux") {
    const prev = env.LD_LIBRARY_PATH ?? ""
    env.LD_LIBRARY_PATH = prev ? `${libDir}:${prev}` : libDir
    const caBundle = env.SSL_CERT_FILE || env.SSL_CERT_DIR ? undefined : hostCaBundle(exists)
    if (caBundle !== undefined) env.SSL_CERT_FILE = caBundle
  }
  return env
}

/** Where the Linux archive's OpenSSL looks for CA certificates: Debian's layout, built in. */
const BUILT_IN_CA_DIR = "/usr/lib/ssl/certs"

/** The CA bundle each family of distributions keeps, most common first. */
const HOST_CA_BUNDLES = [
  "/etc/ssl/certs/ca-certificates.crt", // Debian, Ubuntu, Alpine, Arch
  "/etc/pki/tls/certs/ca-bundle.crt", // Fedora, RHEL, CentOS
  "/etc/ssl/ca-bundle.pem", // openSUSE
  "/etc/ssl/cert.pem", // Alpine's other path, and the BSDs
]

/**
 * The host's CA bundle, for a Linux host without Debian's /usr/lib/ssl. The archive's OpenSSL,
 * which pg_net's libcurl verifies HTTPS with, looks only there, so on Fedora, RHEL or openSUSE every
 * request to an https URL failed its certificate check. OpenSSL reads SSL_CERT_FILE ahead of its
 * built-in paths; one the shell sets is left alone.
 */
function hostCaBundle(exists: (path: string) => boolean): string | undefined {
  if (exists(BUILT_IN_CA_DIR)) return undefined
  return HOST_CA_BUNDLES.find((path) => exists(path))
}

// ---------------------------------------------------------------------------
// initdb
// ---------------------------------------------------------------------------

/** How every local and host connection to a native cluster authenticates. */
export const NATIVE_AUTH_METHOD = "scram-sha-256"

/** What the Postgres build in a bin directory can do, as far as the native cluster's locale goes. */
export interface PgBuild {
  major: number | null
  /** Whether the build has ICU, so a cluster can collate by language. */
  icu: boolean
}

/**
 * initdb's arguments: the superuser `postgres`, with the password in `pwfile`, and password
 * authentication for every connection.
 *
 * This used to be `--auth trust`, which made the passwords the CLI generates decoration: any
 * local process could connect as any role, the superuser included, with any password or none.
 */
export function initdbArgs(dataDir: string, pwfile: string, build: PgBuild): string[] {
  return [
    "-D", dataDir,
    "--username", "postgres",
    `--pwfile=${pwfile}`,
    `--auth-local=${NATIVE_AUTH_METHOD}`,
    `--auth-host=${NATIVE_AUTH_METHOD}`,
    ...nativeLocaleArgs(build),
  ]
}

/**
 * UTF8, as the image's clusters are, on every platform. Given nothing, initdb and createdb took the
 * Windows code page, so a database refused Cyrillic, Greek, CJK and emoji. The image sorts by
 * language (`en_US.utf8`), which is no Windows locale name, so the collation is ICU's en-US, the
 * same order on every platform; LC_CTYPE and LC_COLLATE are C, which goes with any encoding. A
 * build without ICU sorts by code point: the builtin C.UTF-8 on Postgres 17, plain C before it.
 * A provider is named only where the version has it: `--locale-provider` came with 15, and `builtin`
 * with 17; an unknown version gets none.
 */
function nativeLocaleArgs(build: PgBuild): string[] {
  const utf8 = ["--encoding=UTF8", "--locale=C"]
  const major = build.major ?? 0
  if (build.icu && major >= 15) return [...utf8, "--locale-provider=icu", "--icu-locale=en-US"]
  if (major >= 17) return [...utf8, "--locale-provider=builtin", "--builtin-locale=C.UTF-8"]
  return utf8
}

/** createdb's arguments for the project database: as the cluster, from template0, whatever template1 holds. */
export function createdbArgs(connArgs: readonly string[], database: string, build: PgBuild): string[] {
  return [...connArgs, "--template=template0", ...nativeLocaleArgs(build), database]
}

/** The encoding of the database `connArgs` name, as psql reports it, or null when it cannot say. */
export function databaseEncoding(psqlBin: string, connArgs: readonly string[], env: NodeJS.ProcessEnv): string | null {
  const result = spawnSync(psqlBin, [...connArgs, "-X", "-tAc", "SHOW server_encoding"], { encoding: "utf8", env })
  const encoding = (result.stdout ?? "").trim()
  return result.status === 0 && encoding !== "" ? encoding : null
}

/**
 * Whether a build has ICU, from `pg_config --configure`: named with `--with-icu`, or on by default
 * from Postgres 16 unless `--without-icu` turned it off. Nothing to read is no ICU.
 */
export function icuFromConfigure(configure: string, major: number | null): boolean {
  if (configure.includes("--without-icu")) return false
  return configure.includes("--with-icu") || (configure.trim() !== "" && major !== null && major >= 16)
}

/** Whether the ICU libraries (`libicu*`) sit in `pgBinDir` or the `lib` directory beside it. */
export function hasIcuLibraries(pgBinDir: string): boolean {
  return [pgBinDir, join(pgBinDir, "..", "lib")].some((dir) => {
    try {
      return readdirSync(dir).some((name) => name.toLowerCase().startsWith("libicu"))
    } catch {
      return false
    }
  })
}

/**
 * The major version and ICU support of the Postgres build in `pgBinDir`, from initdb and pg_config;
 * from the ICU libraries beside it when pg_config says nothing (a meson build's `--configure` is
 * empty).
 */
export function pgBuild(pgBinDir: string): PgBuild {
  const env = pgSpawnEnv(pgBinDir)
  const version = spawnSync(pgBin(pgBinDir, "initdb"), ["--version"], { encoding: "utf8", env })
  const match = /\(PostgreSQL\)\s+(\d+)/.exec(version.stdout ?? "")
  const major = match?.[1] !== undefined ? Number(match[1]) : null
  const configure = spawnSync(pgBin(pgBinDir, "pg_config"), ["--configure"], { encoding: "utf8", env })
  const said = configure.status === 0 ? (configure.stdout ?? "").trim() : ""
  return { major, icu: said === "" ? hasIcuLibraries(pgBinDir) : icuFromConfigure(said, major) }
}

/** Says, once per new cluster, that a build without ICU sorts text by code point. */
function warnWithoutIcu(build: PgBuild): void {
  if (build.icu) return
  console.warn(
    "[supatype] ⚠  This Postgres build has no ICU, so the new cluster sorts text by code point " +
      "('Zebra' before 'apple'), not by language as the Docker image does.",
  )
}

/**
 * The warning for a project database an older CLI created in another encoding than UTF8, or null.
 * It is left as it is: re-encoding a database is not a thing to do to someone's data unasked.
 */
export function nonUtf8DatabaseWarning(encoding: string | null, database: string, dataDir: string): string | null {
  if (encoding === null || encoding === "UTF8") return null
  return (
    `[supatype] ⚠  Database "${database}" is ${encoding}, not UTF8, so text outside that encoding ` +
    "(Cyrillic, Greek, CJK, emoji) is refused. An older CLI created it so. To start fresh in UTF8, " +
    `stop dev and move or delete ${dataDir}: that removes this local database and everything in it.`
  )
}

/**
 * Prepare native dev's data directory, saying which of the two happens. It printed "Initialising
 * Postgres data directory..." on every start, which read as the cluster being made again; an
 * existing one never was ({@link initdb} returns at once when PG_VERSION is there). `build` is
 * asked only when a cluster is made.
 */
export function ensureCluster(opts: PgOptions, superuserPassword: string, build?: () => PgBuild): void {
  if (existsSync(join(opts.dataDir, "PG_VERSION"))) {
    console.log(`[supatype] Using the existing Postgres data directory ${opts.dataDir}`)
    return
  }
  console.log(`[supatype] Initialising a new Postgres data directory at ${opts.dataDir}...`)
  initdb(opts, superuserPassword, build)
}

/**
 * Initialise a Postgres data directory, with `superuserPassword` for `postgres`.
 * Does nothing if the data directory already contains a PG_VERSION file. `build` is asked only
 * when there is a cluster to create, so a caller that also needs it can ask once.
 */
export function initdb(opts: PgOptions, superuserPassword: string, build: () => PgBuild = () => pgBuild(opts.pgBinDir)): void {
  const pgVersionFile = join(opts.dataDir, "PG_VERSION")
  if (existsSync(pgVersionFile)) return // Already initialised.

  mkdirSync(opts.dataDir, { recursive: true })

  // initdb reads the password from a file, never an argument another process could see. The
  // file lives in a directory of its own, readable by this user only, for the length of the call.
  const pwDir = mkdtempSync(join(tmpdir(), "supatype-initdb-"))
  const pwfile = join(pwDir, "pw")
  try {
    writeFileSync(pwfile, `${superuserPassword}\n`, { mode: 0o600 })
    const built = build()
    warnWithoutIcu(built)
    const args = initdbArgs(opts.dataDir, pwfile, built)
    const result = spawnSync(pgBin(opts.pgBinDir, "initdb"), args, {
      stdio: "inherit",
      encoding: "utf8",
      env: pgSpawnEnv(opts.pgBinDir),
    })
    if (result.status !== 0) {
      throw new Error(`initdb failed (exit ${result.status})`)
    }
  } finally {
    rmSync(pwDir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// start / stop
// ---------------------------------------------------------------------------

/**
 * Start Postgres using pg_ctl.
 * Returns immediately once pg_ctl has handed off to the server process.
 */
/**
 * Whether a native Postgres install carries the masking library.
 *
 * Asked of the filesystem rather than assumed from the provider, because a developer with an archive
 * downloaded before the library was bundled has a native Postgres *without* it. Assuming otherwise
 * would select tier 1 and their next push would be refused by the capability probe.
 *
 * Two layouts: Linux and macOS put extension libraries in `lib/`, the Windows archive in
 * `lib/postgresql/`.
 */
export function nativeMaskLibraryPresent(pgBinDir: string | null | undefined): boolean {
  return nativeLibraryPresent(pgBinDir, "supatype_mask")
}

/**
 * Whether a native Postgres install carries the RESP keyspace.
 *
 * Asked of the filesystem for the same reason as the mask: an archive
 * downloaded before pg_keyspace was bundled has a Postgres without it, and the
 * Windows archive has none at all, because pgrx has no Windows target. Naming it in
 * `shared_preload_libraries` anyway would stop the server starting with "could
 * not access file", which would turn a missing cache into no database.
 */
export function nativeKeyspaceLibraryPresent(pgBinDir: string | null | undefined): boolean {
  return nativeLibraryPresent(pgBinDir, "pg_keyspace")
}

/**
 * Whether the native install carries pg_topics, which runs a schema's Topics. The Linux and macOS
 * archives build it; the Windows one cannot (pgrx has no Windows target), and an archive from
 * before it was bundled has none either.
 */
export function nativeTopicsLibraryPresent(pgBinDir: string | null | undefined): boolean {
  return nativeLibraryPresent(pgBinDir, "pg_topics")
}

/**
 * What supatype-server is told about GraphQL for a native Postgres install: switched off when the
 * install has no pg_graphql, which no native archive carries (it is a pgrx extension, built only
 * into the supatype/postgres image). The server then answers `/graphql/v1` with 501
 * `graphql_unavailable` instead of PostgREST's "could not find the function
 * graphql_public.graphql". Asked of the filesystem, like the mask, so an install that does carry
 * the library keeps GraphQL.
 */
export function nativeGraphqlServerEnv(pgBinDir: string | null | undefined): Record<string, string> {
  return nativeLibraryPresent(pgBinDir, "pg_graphql") ? {} : { SUPATYPE_GRAPHQL_DISABLED: "true" }
}

/**
 * Two layouts: Linux and macOS put extension libraries in `lib/`, the Windows
 * archive in `lib/postgresql/`.
 */
function nativeLibraryPresent(pgBinDir: string | null | undefined, stem: string): boolean {
  if (!pgBinDir) return false
  const prefix = resolvePath(pgBinDir, "..")
  return [`${stem}.so`, `${stem}.dylib`, `${stem}.dll`].some(
    (lib) =>
      existsSync(join(prefix, "lib", lib)) || existsSync(join(prefix, "lib", "postgresql", lib)),
  )
}

/**
 * Where the native RESP keyspace looks for a free port, and how far it looks;
 * the Valkey sidecar that stands in for it looks in the same ports.
 *
 * 6379 first, because that is what a developer's tooling and the Valkey
 * sidecar before it both used, so the familiar port stays the usual answer.
 */
export const KEYSPACE_PORT_BASE = 6379
export const KEYSPACE_PORT_SPAN = 10

/**
 * The first free port in [base, base + span), or null when they are all taken.
 *
 * Binding a port something else already holds would leave Postgres up and the
 * keyspace silently dead. The failure lands in the postmaster log and nowhere
 * a developer is looking, so the port is chosen before the server starts
 * rather than fixed and hoped for.
 *
 * `inUse` is the probe, the real one unless a test needs an answer no other process can change.
 */
export async function firstFreePort(
  base: number,
  span: number,
  inUse: (port: number) => Promise<boolean> = isPortInUse,
): Promise<number | null> {
  for (let port = base; port < base + span; port++) {
    if (!(await inUse(port))) return port
  }
  return null
}

/**
 * The `-o` options pg_ctl passes to the server.
 *
 * Separated from the spawn so the decision is testable. What goes in here is
 * decided by which libraries the archive happens to carry, which is exactly
 * the kind of thing that is wrong in one combination nobody runs locally.
 *
 * Order in `shared_preload_libraries` is load-bearing: pg_keyspace first, then
 * supatype_mask, so the mask stays outermost. pg_keyspace checks this itself
 * and refuses to serve when the order is wrong, deliberately, since RESP
 * would otherwise hand back rows the mask never rewrote. The rest sit between
 * them in the supatype/postgres image's order (PRELOAD_ORDER), each only when
 * the archive carries it: naming a library Postgres cannot find stops it, and
 * an archive from before they were bundled has to start as it did.
 *
 * The sizing is the measured dev profile: ~60 MiB of shared memory, against
 * the extension's own defaults of ~689 MiB before rings and row cache. It is
 * reserved at postmaster start whether or not anything caches, so a local
 * Postgres should not ask for a production keyspace. Durability is ephemeral
 * throughout: nothing in a dev keyspace is the only copy of anything.
 *
 * `wal_level=logical` because realtime decodes changes from a replication slot,
 * and initdb's default, `replica`, refuses to create one: native realtime never
 * ran, while dev announced it. Given on the command line, it beats
 * postgresql.conf, so a cluster created before this takes it at its next start.
 */
export function pgServerOptions(opts: PgOptions): string {
  return `-p ${opts.port} ${pgServerSettings(opts)}`
}

/** {@link pgServerOptions} without the port: every setting a native Postgres starts with. */
function pgServerSettings(opts: PgSettingsOptions): string {
  return pgServerSettingPairs(opts).map(([name, value]) => pgSettingArg(name, value)).join(" ")
}

/**
 * One `-c name=value` of the options pg_ctl hands the server. On Linux and macOS pg_ctl starts
 * Postgres through `/bin/sh`, so a value with a space or a quote, as a password file under a home
 * directory like `/Users/Ada Lovelace` has, is single-quoted for that shell. Every other value is
 * a plain word, as before; Windows, whose archive has no keyspace, is left as it was.
 */
export function pgSettingArg(name: string, value: string, platform: NodeJS.Platform = process.platform): string {
  const arg = `${name}=${value}`
  if (platform === "win32" || /^[\w.,:/=@+-]*$/.test(arg)) return `-c ${arg}`
  return `-c '${arg.replaceAll("'", "'\\''")}'`
}

/** {@link pgServerSettings} as name and value pairs, in the order they are given. */
export function pgServerSettingPairs(opts: PgSettingsOptions): [string, string][] {
  const libs = preloadedLibraries(opts)
  // Room for the background workers of pg_cron, pg_net and pg_topics (five per database) beside
  // Postgres's own: 24, as the image has.
  const pairs: [string, string][] = [["wal_level", "logical"], ["max_worker_processes", "24"]]
  if (libs.length > 0) pairs.push(["shared_preload_libraries", libs.join(",")])
  if (libs.includes("pg_keyspace")) pairs.push(...keyspaceSettings(opts))
  if (libs.includes("pg_cron")) pairs.push(...databaseSetting("cron.database_name", opts), ["cron.use_background_workers", "on"])
  if (libs.includes("pg_net")) pairs.push(...databaseSetting("pg_net.database_name", opts), ["pg_net.batch_size", "200"])
  // pg_topics stays idle until pg_topics.databases names a database, so a schema's Topics need the
  // project's here, as the image's entrypoint sets POSTGRES_DB. No Kafka listener in dev: port 0.
  // One local server has no standby to fail over to, so it is fenced, as the image defaults: without
  // it a durable topic, the default, is refused with "min_durability durable needs
  // pg_topics.failover_is_fenced = on".
  if (libs.includes("pg_topics")) {
    pairs.push(
      ...databaseSetting("pg_topics.databases", opts),
      ["pg_topics.port", "0"],
      ["pg_topics.failover_is_fenced", "on"],
    )
  }
  // PostgreSQL 18 starts with output_plugin_libraries limited to its built-in plugins, so
  // realtime's wal2json slot is refused with "library \"wal2json\" may not be used as an output
  // plugin" until it is listed. The Docker image sets this in config/postgresql.conf; native dev
  // has to pass it too, and only on 18+: an older server rejects the unknown GUC at startup.
  if ((pgBuildMajor(opts) ?? 0) >= 18) pairs.push(["output_plugin_libraries", "wal2json"])
  return pairs
}

/** The build's own PostgreSQL major, queried from the binaries when the caller did not pass it. */
function pgBuildMajor(opts: PgSettingsOptions): number | null {
  return opts.pgMajor === undefined ? pgBuild(opts.pgBinDir).major : opts.pgMajor
}

/** `shared_preload_libraries` in the supatype/postgres image, outermost last. */
const PRELOAD_ORDER = [
  "pg_keyspace",
  "pg_stat_statements",
  "pg_cron",
  "pg_net",
  "plan_filter",
  "safeupdate",
  "pg_topics",
  "supatype_mask",
] as const

/** The libraries to preload: each the archive carries, pg_keyspace only with a port to serve on. */
function preloadedLibraries(opts: PgSettingsOptions): string[] {
  return PRELOAD_ORDER.filter(
    (lib) => nativeLibraryPresent(opts.pgBinDir, lib) && (lib !== "pg_keyspace" || opts.keyspacePort !== undefined),
  )
}

/** `name` set to the project's database, which pg_cron and pg_net run their jobs in; none without one. */
function databaseSetting(name: string, opts: PgSettingsOptions): [string, string][] {
  return opts.database ? [[name, opts.database]] : []
}

/**
 * The keyspace's settings. 0.9.2 release test (N-RB2): it listened on 0.0.0.0 and answered every
 * client, so native dev on Linux served an open, writable store to the network. It listens on
 * loopback only, and reads the `supatype` user's password from the file native dev wrote
 * (native-keyspace.ts), which also makes it refuse every client that has not logged in, from its
 * first accept. With no file it still refuses everyone (`require_auth`), rather than serve them.
 * `nativeKeyspacePort` only asks for a keyspace from an archive that has these settings
 * (KEYSPACE_AUTH_SINCE).
 */
function keyspaceSettings(opts: PgSettingsOptions): [string, string][] {
  const auth: [string, string] = opts.keyspacePasswordFile
    ? ["pg_keyspace.password_file", opts.keyspacePasswordFile]
    : ["pg_keyspace.require_auth", "on"]
  return [
    ["pg_keyspace.port", String(opts.keyspacePort)],
    ["pg_keyspace.listen_address", "127.0.0.1"],
    auth,
    ["pg_keyspace.durability", "ephemeral"],
    ["pg_keyspace.keys", "50000"],
    ["pg_keyspace.ring_mb", "8"],
    ["pg_keyspace.rowcache_mb", "1"],
    ...(opts.keyspaceDatabase ? [["pg_keyspace.database", opts.keyspaceDatabase] satisfies [string, string]] : []),
  ]
}

export function start(opts: PgOptions): void {
  const logPath = opts.logPath ?? join(opts.dataDir, "postgres.log")
  removeStalePidFile(opts.dataDir)
  // Resolved once so the command line and supatype.conf agree on settings that depend on the
  // build's major, and so the binaries are queried once when the caller did not pass it.
  const resolved: PgOptions = opts.pgMajor === undefined ? { ...opts, pgMajor: pgBuild(opts.pgBinDir).major } : opts

  // `supatype_mask` is a planner hook and pg_keyspace registers background
  // workers and shared memory, so both have to be preloaded: `CREATE
  // EXTENSION` alone does nothing for either. Only when the archive actually
  // carries them; see pgServerOptions.
  //
  // Native Postgres was started with no preloaded libraries at all until the
  // mask, which is why field rules could not be enforced on the default
  // `supatype dev`.
  const args = [
    "start",
    "-D", opts.dataDir,
    "-l", logPath,
    "-o", pgServerOptions(resolved),
    "--wait",
  ]

  // PgSettingsOptions is the subset the cluster file reads; the keyspace's per-run settings stay
  // on the command line only. Include the resolved major so the file gets the PG18 allowlist too.
  writeClusterSettings({
    pgBinDir: resolved.pgBinDir,
    dataDir: opts.dataDir,
    ...(resolved.pgMajor !== undefined && { pgMajor: resolved.pgMajor }),
    ...(resolved.database !== undefined && { database: resolved.database }),
  })
  // Read by the server as it starts, so no reload: pg_topics' partition worker logs in this way.
  ensureSuperuserPeerLogin(opts.dataDir, userInfo().username)
  runPgCtlStart(opts, args, logPath)
}

/** The file in the data directory that keeps the settings dev starts the cluster with. */
const CLUSTER_SETTINGS_FILE = "supatype.conf"

/**
 * Keeps {@link pgServerSettings} in the cluster itself, in `supatype.conf`, which its postgresql.conf
 * includes, so a plain `pg_ctl start` of the data directory starts it as dev does. Given on the
 * command line only, it refused: `logical replication slot "supatype_realtime" exists, but
 * "wal_level" < "logical"` (local test round 4). The keyspace's settings, its port chosen per run,
 * stay on the command line only; written at every start, so the file follows the archive's libraries.
 * A directory with no postgresql.conf is no cluster, and is left for pg_ctl to say so.
 */
export function writeClusterSettings(opts: PgSettingsOptions & { dataDir: string }): void {
  const confPath = join(opts.dataDir, "postgresql.conf")
  if (!existsSync(confPath)) return
  // No keyspace port, so none of the keyspace's settings, nor pg_keyspace among the libraries.
  const settled: PgSettingsOptions = {
    pgBinDir: opts.pgBinDir,
    ...(opts.pgMajor !== undefined && { pgMajor: opts.pgMajor }),
    ...(opts.database !== undefined && { database: opts.database }),
  }
  const lines = pgServerSettingPairs(settled).map(([name, value]) => `${name} = '${value}'`)
  const header = "# Written by supatype dev at every start of this cluster; edits are replaced. See postgres-ctl.ts."
  writeFileSync(join(opts.dataDir, CLUSTER_SETTINGS_FILE), `${[header, ...lines].join("\n")}\n`)
  const include = `include_if_exists = '${CLUSTER_SETTINGS_FILE}'`
  const conf = readFileSync(confPath, "utf8")
  if (!conf.includes(include)) writeFileSync(confPath, `${conf}${conf.endsWith("\n") ? "" : "\n"}${include}\n`)
}

/**
 * pg_ctl start, with its errors in a file beside the log, put in the error thrown when it fails.
 * Ctrl+C during the start made it print `could not send stop signal` to dev's terminal, which an
 * interrupted start has no reason to show. Files, not pipes: Postgres inherits the handles, and
 * a pipe would hold this call until Postgres exits. Its stdout is a file too, and not this
 * process's own: under `supatype pg start | tee out` the pipe it would hold open ends only when
 * Postgres does, so the command never returned (S-37). What pg_ctl said is printed afterwards.
 */
/** How runPgCtlStart runs pg_ctl: spawnSync, or a stand-in in tests. Only the exit status is read. */
export type PgCtlSpawn = (command: string, args: string[], options: SpawnSyncOptions) => { status: number | null }

export function runPgCtlStart(opts: PgOptions, args: string[], logPath: string, spawn: PgCtlSpawn = spawnSync): void {
  const errPath = `${logPath}.pg_ctl-stderr`
  const outPath = `${logPath}.pg_ctl-stdout`
  const errFd = openSync(errPath, "w")
  const outFd = openSync(outPath, "w")
  try {
    const result = spawn(pgBin(opts.pgBinDir, "pg_ctl"), args, { stdio: ["ignore", outFd, errFd], env: pgSpawnEnv(opts.pgBinDir) })
    if (result.status !== 0) {
      const detail = readFileSync(errPath, "utf8").trim()
      throw new Error(`pg_ctl start failed (exit ${result.status})${detail ? `: ${detail}` : ""}`)
    }
    const said = readFileSync(outPath, "utf8")
    if (said !== "") process.stdout.write(said)
  } finally {
    closeSync(errFd)
    closeSync(outFd)
  }
}

/**
 * Removes `postmaster.pid` when no process has its pid, saying so. A start cut short by Ctrl+C
 * leaves one, and pg_ctl then warns that another server might be running. One whose process lives,
 * or that names no pid, is left for pg_ctl and Postgres to judge. True when it was removed.
 */
export function removeStalePidFile(dataDir: string, alive: (pid: number) => boolean = pidAlive): boolean {
  const pid = readPostmasterPid(dataDir)?.pid ?? 0
  if (pid <= 0 || alive(pid)) return false
  rmSync(join(dataDir, "postmaster.pid"), { force: true })
  console.log(`[supatype] Removed a stale postmaster.pid (process ${pid} is gone) from ${dataDir}.`)
  return true
}

/** What a data directory's `postmaster.pid` says about the server that wrote it. */
export interface PostmasterPid {
  /** The postmaster's pid; 0 when the first line is not one. */
  pid: number
  /** The data directory it was started on, as Postgres wrote it (forward slashes on Windows too). */
  dataDir: string
  /** The port it listens on; 0 when the file does not say yet. */
  port: number
}

/** `postmaster.pid` in `dataDir`: its first, second and fourth lines. Null when there is none. */
export function readPostmasterPid(dataDir: string): PostmasterPid | null {
  const pidFile = join(dataDir, "postmaster.pid")
  if (!existsSync(pidFile)) return null
  const lines = readFileSync(pidFile, "utf8").split("\n").map((line) => line.trim())
  const whole = (line: string | undefined): number => (/^\d+$/.test(line ?? "") ? Number(line) : 0)
  return { pid: whole(lines[0]), dataDir: lines[1] ?? "", port: whole(lines[3]) }
}

/**
 * Stop Postgres using pg_ctl (fast mode), when it is running.
 *
 * Ctrl+C in a terminal reaches Postgres as well as `supatype dev`, so by the time dev stops it,
 * Postgres has usually shut itself down, and pg_ctl printed `PID file ... does not exist` on every
 * exit. No pid file means no server to stop. A stop that leaves the pid file in place did fail,
 * and says so, where it used to be ignored along with the harmless case; unless `quiet`, for an
 * interrupted start that ends with one line of its own.
 */
export function stop(opts: PgOptions, { quiet = false }: { quiet?: boolean } = {}): void {
  const pidFile = join(opts.dataDir, "postmaster.pid")
  if (!existsSync(pidFile)) return
  const result = spawnSync(pgBin(opts.pgBinDir, "pg_ctl"), ["stop", "-D", opts.dataDir, "-m", "fast", "--wait"], {
    stdio: "pipe",
    encoding: "utf8",
    env: pgSpawnEnv(opts.pgBinDir),
  })
  // Gone meanwhile: it finished shutting down on its own while pg_ctl looked.
  if (result.status === 0 || !existsSync(pidFile) || quiet) return
  const said = (result.stderr ?? "").trim() || (result.error !== undefined ? result.error.message : `exit ${result.status}`)
  console.warn(`[supatype] Could not stop Postgres (data directory ${opts.dataDir}): ${said}`)
}

/** Ask the running server to re-read its configuration, pg_hba.conf included. */
export function reload(opts: PgOptions): void {
  const result = spawnSync(pgBin(opts.pgBinDir, "pg_ctl"), ["reload", "-D", opts.dataDir], {
    stdio: "pipe",
    encoding: "utf8",
    env: pgSpawnEnv(opts.pgBinDir),
  })
  if (result.status !== 0) {
    throw new Error(`pg_ctl reload failed (exit ${result.status}): ${(result.stderr ?? "").trim()}`)
  }
}

// ---------------------------------------------------------------------------
// waitReady
// ---------------------------------------------------------------------------

/**
 * Wait until Postgres is accepting connections.
 * Polls pg_isready every 200ms up to timeoutMs.
 * Throws if the timeout is exceeded.
 */
export async function waitReady(opts: PgOptions, timeoutMs = 10_000): Promise<void> {
  const bin = pgBin(opts.pgBinDir, "pg_isready")
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const result = spawnSync(bin, ["-p", String(opts.port), "-q"], {
      encoding: "utf8",
      env: pgSpawnEnv(opts.pgBinDir),
    })
    if (result.status === 0) return

    await sleep(200)
  }

  throw new Error(
    `Postgres did not become ready within ${timeoutMs}ms on port ${opts.port}`,
  )
}

// ---------------------------------------------------------------------------
// Port check
// ---------------------------------------------------------------------------

/**
 * Can this port be bound on loopback?
 *
 * Only loopback, never `0.0.0.0`. Windows asks the user to let a program through its firewall the
 * first time it listens on any other address, and remembers the answer per program file, so a
 * wildcard probe asked on every CLI upgrade. A wildcard listener, which is what compose publishes,
 * already answers the loopback connect in {@link isPortInUse}. A Windows excluded port range
 * refuses a loopback bind too (EACCES).
 */
async function bindFails(port: number, host: "127.0.0.1"): Promise<boolean> {
  const { createServer } = await import("node:net")
  return new Promise((resolve) => {
    const server = createServer()
    server.once("error", (err: NodeJS.ErrnoException) => {
      // EADDRINUSE: something is listening. EACCES: Windows excluded/reserved port range.
      resolve(err.code === "EADDRINUSE" || err.code === "EACCES")
    })
    server.once("listening", () => {
      server.close(() => resolve(false))
    })
    server.listen(port, host)
  })
}

/**
 * Is something answering on this port?
 *
 * Binding is not enough on its own. Docker Desktop publishes through a proxy that does not hold a
 * bind a normal socket can see, so `bindFails` succeeds while nginx on that port answers HTTP 200.
 * Measured on Windows: bind says free, curl says 200. `supatype dev` believed the bind, handed the
 * port to compose, and compose failed with "Bind for 0.0.0.0:5432 failed: port is already
 * allocated". Connecting is what notices.
 */
export async function connectSucceeds(port: number, timeoutMs = 400, host = "127.0.0.1"): Promise<boolean> {
  const { connect } = await import("node:net")
  return new Promise((resolve) => {
    const socket = connect({ port, host })
    const done = (answer: boolean): void => {
      socket.destroy()
      resolve(answer)
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false))
    socket.once("error", () => done(false))
  })
}

/**
 * True when the port cannot be used for a new listener.
 *
 * Either signal is enough. Reporting a port busy when it is usable costs an increment in
 * `findNextFreePort`; reporting it free when it is not costs a failed `docker compose up`, which is
 * the failure this exists to prevent.
 */
export async function isPortInUse(port: number): Promise<boolean> {
  if (await connectSucceeds(port)) return true
  return bindFails(port, "127.0.0.1")
}

/**
 * True when the port is taken on either loopback. A dev server on Node's default `localhost` can
 * listen on [::1] alone (Windows resolves it there first), which {@link isPortInUse} cannot see:
 * a bind on 127.0.0.1 succeeds beside it. 0.9.1 release test (FF21): init proposed Vite's 5173
 * while another project's app held it.
 */
export async function isLoopbackPortInUse(port: number): Promise<boolean> {
  return (await isPortInUse(port)) || (await connectSucceeds(port, 400, "::1"))
}

/** The command that shows what holds `port`, for this platform. */
export function portCheckCommand(port: number): string {
  return process.platform === "win32" ? `netstat -ano | findstr :${port}` : `lsof -i :${port}`
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the full path to a Postgres binary, appending .exe on Windows. */
export function pgBin(binDir: string, name: string): string {
  return join(binDir, process.platform === "win32" ? `${name}.exe` : name)
}
