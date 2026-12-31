import pg from "pg"
import { isServiceRole, type JwtPayload } from "./auth.js"
import { config } from "./env.js"
import { isPolicyViolation, isUniqueViolation } from "./pg-errors.js"
import { effectiveStorageQuota } from "./quota.js"

const pool = new pg.Pool({ connectionString: config.databaseUrl })

/** Close every pooled connection, so a database going away afterwards raises nothing here. */
export async function closePool(): Promise<void> {
  await pool.end()
}

// ─── Types ──────────────────────────────────────────────────────────────────────

export type BucketAccessMode = "public" | "private" | "custom"

export interface BucketRow {
  id: string
  name: string
  public: boolean
  file_size_limit: number | null
  allowed_mime_types: string[] | null
  /** NULL when the schema engine wrote a bucket that declares no mode; see accessModeOf. */
  access_mode: BucketAccessMode | null
  /** Optional raw S3 bucket policy JSON from schema / API. */
  s3_bucket_policy: string | null
  created_at: string
  updated_at: string
}

/**
 * A bucket row as node-postgres reads it: `file_size_limit` is a bigint, which it reads as text.
 * {@link bucketRow} makes it the number BucketRow says, which every limit the service accepts
 * (bucket-rules.ts) can be exactly. Handed on as text, rows gave `"1000"` (local test round 4).
 */
type RawBucketRow = Omit<BucketRow, "file_size_limit"> & { file_size_limit: string | number | null }

function bucketRow(raw: RawBucketRow): BucketRow {
  return { ...raw, file_size_limit: raw.file_size_limit === null ? null : Number(raw.file_size_limit) }
}

/**
 * A `storage.objects` row as node-postgres reads it: timestamps arrive as `Date`.
 *
 * No `path_tokens`. The service's own bootstrap adds that column but the engine's does not, so a row
 * has it only when the service created the table, and nothing here reads it.
 */
export interface ObjectRow {
  id: string
  bucket_id: string
  name: string
  owner: string | null
  metadata: Record<string, unknown> | null
  /** Which stored copy of the bytes is live; null for an object written before versions. */
  version: string | null
  created_at: Date
  updated_at: Date
  last_accessed_at: Date
}

/** An object as a list answers it: every column but `version`, which names an internal S3 key. */
export type ListedObjectRow = Omit<ObjectRow, "version">

/**
 * The columns of `ListedObjectRow`, named rather than `*`, so a row has the same fields whichever
 * bootstrap created the table (the service's adds `path_tokens`; the engine's does not).
 */
const LISTED_OBJECT_COLUMNS = "id, bucket_id, name, owner, metadata, created_at, updated_at, last_accessed_at"

// ─── Schema bootstrap ───────────────────────────────────────────────────────────

export async function ensureSchema(): Promise<void> {
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS storage;

    CREATE TABLE IF NOT EXISTS storage.buckets (
      id text PRIMARY KEY,
      name text NOT NULL UNIQUE,
      public boolean NOT NULL DEFAULT false,
      file_size_limit bigint,
      allowed_mime_types text[],
      access_mode text NOT NULL DEFAULT 'private',
      s3_bucket_policy text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text NOT NULL REFERENCES storage.buckets(id),
      name text NOT NULL,
      owner uuid,
      metadata jsonb,
      version text,
      path_tokens text[] GENERATED ALWAYS AS (string_to_array(name, '/')) STORED,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      last_accessed_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (bucket_id, name)
    );

    CREATE INDEX IF NOT EXISTS idx_objects_bucket_name ON storage.objects(bucket_id, name);

    ALTER TABLE storage.buckets ADD COLUMN IF NOT EXISTS access_mode text NOT NULL DEFAULT 'private';
    ALTER TABLE storage.buckets ADD COLUMN IF NOT EXISTS s3_bucket_policy text;
    ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS last_accessed_at timestamptz NOT NULL DEFAULT now();
    ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS version text;
  `)
}

/** Get total storage usage across all buckets in bytes. */
export async function getTotalStorageUsage(): Promise<number> {
  const res = await pool.query<{ total: string }>(
    `SELECT COALESCE(SUM((metadata->>'size')::bigint), 0) AS total FROM storage.objects`,
  )
  return parseInt(res.rows[0]?.total ?? "0", 10)
}

// ─── Bucket CRUD ────────────────────────────────────────────────────────────────

/**
 * A new bucket in `accessMode`. `public` is written from the mode, true exactly when it is
 * `public`, so the two never disagree; see bucket-access.ts.
 */
export async function createBucket(
  id: string,
  name: string,
  accessMode: BucketAccessMode,
  fileSizeLimit?: number | null,
  allowedMimeTypes?: string[] | null,
  s3BucketPolicy?: string | null,
): Promise<BucketRow> {
  const res = await pool.query<RawBucketRow>(
    `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types, access_mode, s3_bucket_policy)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      id,
      name,
      accessMode === "public",
      fileSizeLimit ?? null,
      allowedMimeTypes ?? null,
      accessMode,
      s3BucketPolicy ?? null,
    ],
  )
  return bucketRow(res.rows[0]!)
}

export async function getBucket(id: string): Promise<BucketRow | null> {
  const res = await pool.query<RawBucketRow>(
    `SELECT * FROM storage.buckets WHERE id = $1`,
    [id],
  )
  const row = res.rows[0]
  return row === undefined ? null : bucketRow(row)
}

export async function listBuckets(): Promise<BucketRow[]> {
  const res = await pool.query<RawBucketRow>(
    `SELECT * FROM storage.buckets ORDER BY name`,
  )
  return res.rows.map(bucketRow)
}

/** Changes what `updates` names. A new `access_mode` writes `public` with it, as createBucket does. */
export async function updateBucket(
  id: string,
  updates: {
    file_size_limit?: number | null
    allowed_mime_types?: string[] | null
    access_mode?: BucketAccessMode
    s3_bucket_policy?: string | null
  },
): Promise<BucketRow | null> {
  const sets: string[] = []
  const values: unknown[] = []
  let idx = 1

  if (updates.access_mode !== undefined) {
    sets.push(`public = $${idx++}`)
    values.push(updates.access_mode === "public")
  }
  if (updates.file_size_limit !== undefined) {
    sets.push(`file_size_limit = $${idx++}`)
    values.push(updates.file_size_limit)
  }
  if (updates.allowed_mime_types !== undefined) {
    sets.push(`allowed_mime_types = $${idx++}`)
    values.push(updates.allowed_mime_types)
  }
  if (updates.access_mode !== undefined) {
    sets.push(`access_mode = $${idx++}`)
    values.push(updates.access_mode)
  }
  if (updates.s3_bucket_policy !== undefined) {
    sets.push(`s3_bucket_policy = $${idx++}`)
    values.push(updates.s3_bucket_policy)
  }
  if (sets.length === 0) return getBucket(id)

  sets.push(`updated_at = now()`)
  values.push(id)

  const res = await pool.query<RawBucketRow>(
    `UPDATE storage.buckets SET ${sets.join(", ")} WHERE id = $${idx} RETURNING *`,
    values,
  )
  const row = res.rows[0]
  return row === undefined ? null : bucketRow(row)
}

export async function deleteBucketRow(id: string): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM storage.buckets WHERE id = $1`,
    [id],
  )
  return (res.rowCount ?? 0) > 0
}

/**
 * Delete every object in a bucket: its rows, and through `deleteBytes`, its stored bytes.
 *
 * In one transaction, with the bytes deleted before it commits. Emptying used to remove only the
 * rows and leave every file in S3; deleting the rows first and the bytes after would leave the
 * files stranded if the object store failed part way, with no rows left to retry from. Here a
 * failure rolls the rows back, and running it again finishes the job: deleting a key twice is
 * harmless.
 */
export async function emptyBucket(
  id: string,
  deleteBytes: (objects: StoredObject[]) => Promise<void>,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const res = await client.query<StoredObject>(
      `DELETE FROM storage.objects WHERE bucket_id = $1 RETURNING name, version`,
      [id],
    )
    await deleteBytes(res.rows)
    await client.query("COMMIT")
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw err
  } finally {
    client.release()
  }
}

// ─── Object metadata ────────────────────────────────────────────────────────────

/**
 * Whether an object exists, with the service's own connection.
 *
 * Only for a caller already allowed to read it, as signing in a public bucket is: asked of anyone
 * else, the answer is what tells them which names a private bucket holds (`readVerdict`).
 */
export async function objectExists(bucketId: string, name: string): Promise<boolean> {
  const res = await pool.query(`SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [bucketId, name])
  return (res.rowCount ?? 0) > 0
}

/**
 * Roles a caller may act as.
 *
 * An allowlist because the value comes from a JWT claim and becomes the session's role. These are
 * the three the gateway issues.
 */
const CALLER_ROLES = new Set(["anon", "authenticated", "service_role"])

type Privilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE"

/** The caller's role is not one the gateway issues, so it never reaches the database. */
export class UnknownRole extends Error {
  constructor(readonly role: string) {
    super(`${role} is not a caller role`)
    this.name = "UnknownRole"
  }
}

/** The caller's role has none of the grants on `storage.objects` its bucket rules need. */
export class MissingGrant extends Error {
  constructor(readonly role: string) {
    super(`${role} holds no grant on storage.objects for this operation`)
    this.name = "MissingGrant"
  }
}

/**
 * Run `fn` in one transaction, as the caller.
 *
 * Every read, write and delete of `storage.objects` made for a request runs through here, so the
 * policies generated from the bucket's declared rules decide it, rather than a second copy of those
 * rules in this service. Writes used to run on the shared pool, which connects as the database owner
 * and bypasses row level security. The policies were right and nothing consulted them, so the anon
 * key could upload to a bucket declaring `create: BucketLoggedIn` (supatype#81) and any signed-in
 * user could delete anyone's files (supatype#82).
 *
 * The service role is not switched: it is the server's own key, and the owner connection is what it
 * has always run as. Everything set here is local to the transaction, so a pooled connection is
 * never handed on still wearing a caller's role. Ends with `end` when `fn` resolves (a rehearsal
 * passes ROLLBACK) and rolls back when it throws.
 *
 * @throws {UnknownRole} for a role the gateway does not issue.
 * @throws {MissingGrant} when the database predates the grants `privileges` names.
 */
async function asCaller<T>(
  jwt: JwtPayload,
  privileges: readonly Privilege[],
  fn: (client: pg.PoolClient) => Promise<T>,
  end: "COMMIT" | "ROLLBACK" = "COMMIT",
  before?: (client: pg.PoolClient) => Promise<void>,
): Promise<T> {
  if (!CALLER_ROLES.has(jwt.role)) throw new UnknownRole(jwt.role)
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    if (before) await before(client)
    if (!isServiceRole(jwt)) await becomeCaller(client, jwt, privileges)
    const result = await fn(client)
    await client.query(end)
    return result
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw err
  } finally {
    client.release()
  }
}

/**
 * Wear the caller's identity for the rest of the transaction, and confirm their role holds the
 * grants the operation needs. One statement for all of it, so this costs one round trip.
 *
 * `auth.uid()` and `auth.role()` read the claims, which is what the generated policies call.
 * `set_config('role', ...)` is `SET LOCAL ROLE` taking a parameter, so the claim never becomes SQL
 * text. The grant check names the role, so it does not depend on the switch having happened.
 *
 * Asked up front because a write refused by a policy and a write refused for want of a grant share
 * one SQLSTATE, and they mean opposite things: one is the bucket's rule working, the other is a
 * deployment whose database predates the grants, which `supatype push` fixes.
 */
async function becomeCaller(client: pg.PoolClient, jwt: JwtPayload, privileges: readonly Privilege[]): Promise<void> {
  const res = await client.query<{ held: boolean }>(
    `SELECT set_config('request.jwt.claims', $1, true),
            set_config('request.jwt.claim.sub', $2, true),
            set_config('role', $3, true),
            has_schema_privilege($3, 'storage', 'USAGE')
              AND (SELECT bool_and(has_table_privilege($3, 'storage.objects', p))
                     FROM unnest($4::text[]) AS p) AS held`,
    [JSON.stringify(jwt), jwt.sub ?? "", jwt.role, privileges],
  )
  if (res.rows[0]?.held !== true) throw new MissingGrant(jwt.role)
}

/** Log once per refusal what the operator has to run. */
export function reportMissingGrant(err: MissingGrant): void {
  console.error(
    `[storage] permission denied on storage.objects as ${err.role}. This deployment's database is ` +
      "missing the grants the bucket rules need. Run `supatype push` to apply them.",
  )
}

/**
 * What a caller's read of one object comes to, according to the database.
 *
 * - `visible`: the caller's read rule shows them the object.
 * - `hidden`: they cannot see it, and their rule would let them read the name if it held a file
 *   nobody owns, so the answer is the 404 a missing name gets. An object they cannot see answers
 *   the same, so the answer never says whether it exists.
 * - `refused`: their rule would not let them read the name at all, so present or missing it is a
 *   403. 0.9.1 release test: a missing name answered 404 and an existing one 403, so the anon key
 *   could probe which names a private bucket holds.
 */
export type ReadVerdict = "visible" | "hidden" | "refused"

/**
 * Decide a read by the bucket's declared read rule, which already exists as RLS policies on
 * `storage.objects`, so asking Postgres is asking the rule itself. Existence is never asked past
 * the caller's rules: the middleware used to look the object up on the owner connection, which is
 * how a missing name came to answer differently from one the caller could not see.
 */
export async function readVerdict(bucketId: string, name: string, jwt: JwtPayload): Promise<ReadVerdict> {
  try {
    return await asCaller(jwt, ["SELECT"], async (client) => {
      const seen = await client.query(`SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2 LIMIT 1`, [
        bucketId,
        name,
      ])
      if ((seen.rowCount ?? 0) > 0) return "visible"
      // The service role reads every row, so for it nothing seen is nothing there.
      if (isServiceRole(jwt)) return "hidden"
      return (await unownedReadable(client, bucketId, name)) ? "hidden" : "refused"
    })
  } catch (err) {
    // Refused rather than rethrown: a missing grant must never read as "allowed", and a 500 naming
    // a Postgres table tells an operator nothing about what to do. The log says what to run.
    if (err instanceof MissingGrant) reportMissingGrant(err)
    if (err instanceof MissingGrant || err instanceof UnknownRole) return "refused"
    throw err
  }
}

/** The read policies on `storage.objects` that apply to the role the transaction is wearing. */
const READ_POLICIES = `
  SELECT c.relrowsecurity AS rls, p.polpermissive AS permissive, pg_get_expr(p.polqual, p.polrelid) AS qual
    FROM pg_catalog.pg_class AS c
    LEFT JOIN pg_catalog.pg_policy AS p
      ON p.polrelid = c.oid
     AND p.polcmd IN ('r', '*')
     AND p.polqual IS NOT NULL
     AND (0::oid = ANY (p.polroles)
          OR EXISTS (SELECT 1 FROM unnest(p.polroles) AS r WHERE pg_has_role(current_user, r, 'MEMBER')))
   WHERE c.oid = 'storage.objects'::regclass`

/**
 * Would the caller's read rule show them `name` if it held a file nobody owns?
 *
 * Postgres applies row level security only to rows that exist, so the policies are evaluated here
 * the way it would: any permissive one, and every restrictive one, against a row of the table's
 * own type holding only the bucket and the name. Run as the caller, so `auth.uid()` and anything a
 * policy reads answer as they would for a real row. The expressions come from the catalog, written
 * by whoever may create policies on the table, so they are SQL already, not request input.
 */
async function unownedReadable(client: pg.PoolClient, bucketId: string, name: string): Promise<boolean> {
  const res = await client.query<{ rls: boolean; permissive: boolean | null; qual: string | null }>(READ_POLICIES)
  if (res.rows[0]?.rls !== true) return true
  const quals = (permissive: boolean): string[] =>
    res.rows.flatMap((p) => (p.permissive === permissive && p.qual !== null ? [`(${p.qual})`] : []))
  const anyOf = quals(true)
  if (anyOf.length === 0) return false
  const where = [`(${anyOf.join(" OR ")})`, ...quals(false)].join(" AND ")
  const row = JSON.stringify({ bucket_id: bucketId, name })
  const answer = await client.query<{ allowed: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM json_populate_record(NULL::storage.objects, $1::json) AS objects WHERE ${where}) AS allowed`,
    [row],
  )
  return answer.rows[0]?.allowed === true
}

/** An object's name and which stored copy of its bytes is live. */
export interface StoredObject {
  name: string
  version: string | null
}

/** What the rules said about an upload. */
export type WriteOutcome = "written" | "exists" | "refused"

/** An object to record. Its owner is always the caller, so it is not a field here. */
export interface ObjectWrite {
  bucketId: string
  name: string
  metadata: Record<string, unknown>
}

/** What recording an object's row came to, before any quota refusal. */
type WriteResult =
  | { outcome: "written"; replaced: StoredObject | null }
  | { outcome: "exists" | "refused" }

/** A committed write, and the version it replaced, whose bytes are now the caller's to delete. */
export type CommittedWrite = WriteResult | { outcome: "over_quota"; usage: number; quota: number }

const QUOTA_LOCK = "storage.quota"

/** A commit that would take the project past its storage quota. */
class StorageQuotaExceeded extends Error {
  constructor(readonly usage: number, readonly quota: number) {
    super("storage quota exceeded")
  }
}

function metadataSize(metadata: Record<string, unknown>): number {
  const size = metadata["size"]
  return typeof size === "number" && Number.isFinite(size) && size > 0 ? size : 0
}

function uploadPrivileges(upsert: boolean): Privilege[] {
  return upsert ? ["SELECT", "INSERT", "UPDATE"] : ["INSERT"]
}

/**
 * Would the bucket's rules accept this upload? Asked before any bytes are read into S3.
 *
 * The row is written as the caller, so the policies decide, and then rolled back. Supabase's
 * storage-api checks the same way (`testPermission`). The bytes are uploaded with no transaction
 * open, and `commitUploadAs` asks the rules again when it records the row.
 *
 * @throws {MissingGrant} when the database predates the grants this needs.
 * @throws {UnknownRole} for a role the gateway does not issue.
 */
export async function checkUploadAs(jwt: JwtPayload, write: ObjectWrite, upsert: boolean): Promise<WriteOutcome> {
  return asCaller(
    jwt,
    uploadPrivileges(upsert),
    async (client) => (await writeRow(client, write, jwt.sub ?? null, upsert, null)).outcome,
    "ROLLBACK",
  )
}

/**
 * Record an upload whose bytes are already stored under `version`, as the caller.
 *
 * As the caller rather than as the owner, unlike Supabase, so the rules are asked again at the
 * moment the row is written and nothing that changed since the check slips through. Uploads to one
 * path are serialised by an advisory lock, so of two concurrent creates one wins and the other is
 * `exists`. An overwrite keeps the object's owner.
 *
 * @throws {MissingGrant} when the database predates the grants this needs.
 * @throws {UnknownRole} for a role the gateway does not issue.
 */
export async function commitUploadAs(
  jwt: JwtPayload,
  write: ObjectWrite,
  upsert: boolean,
  version: string,
): Promise<CommittedWrite> {
  try {
    return await asCaller(
      jwt,
      uploadPrivileges(upsert),
      async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `storage.objects/${write.bucketId}/${write.name}`,
        ])
        return writeRow(client, write, jwt.sub ?? null, upsert, version)
      },
      "COMMIT",
      (client) => checkQuotaAtCommit(client, write, upsert),
    )
  } catch (err) {
    if (err instanceof StorageQuotaExceeded) return { outcome: "over_quota", usage: err.usage, quota: err.quota }
    throw err
  }
}

/** Serialise commits and check the projected total against the quota, on the owner connection. */
async function checkQuotaAtCommit(client: pg.PoolClient, write: ObjectWrite, upsert: boolean): Promise<void> {
  const quota = effectiveStorageQuota()
  if (quota === -1) return
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [QUOTA_LOCK])
  const usage = await storageUsageAtCommit(client, write, upsert)
  if (usage.current - usage.replaced + metadataSize(write.metadata) > quota) {
    throw new StorageQuotaExceeded(usage.current, quota)
  }
}

async function storageUsageAtCommit(
  client: pg.PoolClient,
  write: ObjectWrite,
  upsert: boolean,
): Promise<{ current: number; replaced: number }> {
  const res = await client.query<{ current: string; replaced: string }>(
    `SELECT COALESCE(SUM((metadata->>'size')::bigint), 0) AS current,
            CASE WHEN $3::boolean
              THEN COALESCE(SUM(CASE WHEN bucket_id = $1 AND name = $2 THEN (metadata->>'size')::bigint ELSE 0 END), 0)
              ELSE 0
            END AS replaced
       FROM storage.objects`,
    [write.bucketId, write.name, upsert],
  )
  return {
    current: parseInt(res.rows[0]?.current ?? "0", 10),
    replaced: parseInt(res.rows[0]?.replaced ?? "0", 10),
  }
}

/** Overwrite the object when asked to and allowed to, otherwise insert it. */
async function writeRow(
  client: pg.PoolClient,
  write: ObjectWrite,
  owner: string | null,
  upsert: boolean,
  version: string | null,
): Promise<WriteResult> {
  if (upsert) {
    const replaced = await overwriteObject(client, write, version)
    if (replaced !== undefined) return { outcome: "written", replaced }
  }
  return insertObject(client, write, owner, upsert, version)
}

/**
 * Overwrite the object if it exists and the caller's update rule allows it, returning the version
 * it replaced, or undefined when nothing was overwritten.
 */
async function overwriteObject(
  client: pg.PoolClient,
  write: ObjectWrite,
  version: string | null,
): Promise<StoredObject | null | undefined> {
  // Rows the update rule does not allow are filtered out rather than raising, so "no row" means
  // either absent or not the caller's to change, and the insert after this tells the two apart.
  const res = await client.query<{ previous: string | null }>(
    `UPDATE storage.objects AS o
        SET metadata = $3, version = $4, updated_at = now(), last_accessed_at = now()
       FROM (SELECT id, version AS previous FROM storage.objects WHERE bucket_id = $1 AND name = $2) AS p
      WHERE o.id = p.id
      RETURNING p.previous`,
    [write.bucketId, write.name, JSON.stringify(write.metadata), version],
  )
  const previous = res.rows[0]
  return previous === undefined ? undefined : { name: write.name, version: previous.previous }
}

async function insertObject(
  client: pg.PoolClient,
  write: ObjectWrite,
  owner: string | null,
  upsert: boolean,
  version: string | null,
): Promise<WriteResult> {
  try {
    await client.query(
      `INSERT INTO storage.objects (bucket_id, name, owner, metadata, version) VALUES ($1, $2, $3, $4, $5)`,
      [write.bucketId, write.name, owner, JSON.stringify(write.metadata), version],
    )
    return { outcome: "written", replaced: null }
  } catch (err) {
    // Present but not updatable by this caller, when they asked to overwrite it.
    if (isUniqueViolation(err)) return { outcome: upsert ? "refused" : "exists" }
    if (isPolicyViolation(err)) return { outcome: "refused" }
    throw err
  }
}

/**
 * Delete objects as the caller, returning what Postgres actually deleted.
 *
 * Names the delete rule does not allow are filtered out, not raised, so the result is exactly what
 * the caller was entitled to remove. The caller deletes the bytes for those names only, and only
 * after this has committed: deleting from S3 first is how a refused delete still lost the files.
 */
export async function deleteObjectsAs(jwt: JwtPayload, bucketId: string, names: string[]): Promise<StoredObject[]> {
  if (names.length === 0) return []
  return asCaller(jwt, ["SELECT", "DELETE"], async (client) => {
    const res = await client.query<StoredObject>(
      `DELETE FROM storage.objects WHERE bucket_id = $1 AND name = ANY($2) RETURNING name, version`,
      [bucketId, names],
    )
    return res.rows
  })
}

/**
 * One entry of a folder listing: an object in the folder, or a subfolder, which has no row of its
 * own and so is null in every column but its bucket and name. The name is relative to the folder.
 */
export type FolderEntryRow = { [K in keyof ListedObjectRow]: K extends "bucket_id" | "name" ? string : ListedObjectRow[K] | null }

/** What to list: a folder ("" for the bucket root, else ending in "/"), a search, and a page. */
export interface FolderQuery {
  folder: string
  /** Matched case-insensitively against each entry's name, every character literal; "" for all. */
  search: string
  limit: number
  offset: number
}

/** `text` as a LIKE pattern that matches only itself, for `ESCAPE '\'`. */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/**
 * A folder's direct children as the caller may read them: one entry per subfolder holding a
 * readable object, then the objects in the folder, folders first, each by name in byte order.
 *
 * `starts_with` rather than `LIKE`, which read `%` and `_` in a prefix as wildcards. The columns are
 * named rather than `*`, so the answer is the same whichever bootstrap created the table. $1 bucket,
 * $2 folder, $3 search pattern.
 */
const FOLDER_ENTRIES = `
  WITH scoped AS (
    SELECT ${LISTED_OBJECT_COLUMNS}, substr(name, char_length($2) + 1) AS rest
      FROM storage.objects
     WHERE bucket_id = $1 AND starts_with(name, $2) AND char_length(name) > char_length($2)
  ), entries AS (
    SELECT DISTINCT NULL::uuid AS id, $1 AS bucket_id, split_part(rest, '/', 1) AS name, NULL::uuid AS owner,
           NULL::jsonb AS metadata, NULL::timestamptz AS created_at, NULL::timestamptz AS updated_at,
           NULL::timestamptz AS last_accessed_at, 0 AS kind
      FROM scoped WHERE strpos(rest, '/') > 0
    UNION ALL
    SELECT id, bucket_id, rest AS name, owner, metadata, created_at, updated_at, last_accessed_at, 1 AS kind
      FROM scoped WHERE strpos(rest, '/') = 0
  )
  SELECT * FROM entries WHERE name ILIKE '%' || $3 || '%' ESCAPE '\\'`

/** A folder listing as the caller, and how many entries match it in all. */
export async function listFolderAs(
  jwt: JwtPayload,
  bucketId: string,
  query: FolderQuery,
): Promise<{ entries: FolderEntryRow[]; total: number }> {
  const params = [bucketId, query.folder, likeLiteral(query.search)]
  return asCaller(jwt, ["SELECT"], async (client) => {
    const page = await client.query<FolderEntryRow & { kind: number }>(
      `${FOLDER_ENTRIES} ORDER BY kind, name COLLATE "C" LIMIT $4 OFFSET $5`,
      [...params, query.limit, query.offset],
    )
    const count = await client.query<{ total: string }>(`SELECT count(*) AS total FROM (${FOLDER_ENTRIES}) AS matching`, params)
    const entries = page.rows.map(({ kind: _kind, ...entry }) => entry)
    return { entries, total: Number(count.rows[0]?.total ?? 0) }
  })
}

/** Whether a bucket holds any object, with the service's own connection. */
export async function bucketHasObjects(bucketId: string): Promise<boolean> {
  const res = await pool.query(`SELECT 1 FROM storage.objects WHERE bucket_id = $1 LIMIT 1`, [bucketId])
  return (res.rowCount ?? 0) > 0
}

/**
 * Record that an object was read, and say which version of its bytes to serve.
 *
 * Undefined when there is no such object. One statement for both, since every download needs the
 * version and already touched the row.
 */
export async function touchObject(bucketId: string, name: string): Promise<StoredObject | undefined> {
  const res = await pool.query<StoredObject>(
    `UPDATE storage.objects SET last_accessed_at = now() WHERE bucket_id = $1 AND name = $2
     RETURNING name, version`,
    [bucketId, name],
  )
  return res.rows[0]
}
