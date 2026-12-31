import { randomUUID } from "node:crypto"
import type { RequestContext } from "../server.js"
import { sendJson, readBodyUpTo, readShapedJson } from "../server.js"
import * as db from "../db.js"
import * as store from "../object-store.js"
import type { StoredBytes } from "../disk-store.js"
import { parseTransformParams, transformImage, UnrenderableImageError } from "../transform.js"
import { config } from "../env.js"
import { getEffectiveMaxUploadSize, oversizeRefusal, quotaExceededBody, uploadRefusal, validateFileSize } from "../middleware/storage-limits.js"
import { checkReadAccess } from "../middleware/access-control.js"
import type { JwtPayload } from "../auth.js"
import { createSignedToken, verifySignedToken } from "../middleware/signed-urls.js"
import { folderOf, objectName, refusedName } from "../object-names.js"
import { applyCorsHeaders } from "../middleware/cors.js"
import { servesAnonymously } from "../bucket-access.js"
import { objectDownloadHeaders, singleContentType } from "../download-headers.js"
import { isNumber, isString, isUnknown, optional } from "../json.js"

// ─── MIME type inference ─────────────────────────────────────────────────────────

const MIME_MAP: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".bmp": "image/bmp",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".pdf": "application/pdf", ".zip": "application/zip",
  ".json": "application/json", ".xml": "application/xml",
  ".txt": "text/plain", ".csv": "text/csv",
  ".html": "text/html", ".css": "text/css", ".js": "application/javascript",
}

function inferMime(path: string, headerValue: string): string {
  if (headerValue && headerValue !== "application/octet-stream") {
    return singleContentType(headerValue) ?? "application/octet-stream"
  }
  const dot = path.lastIndexOf(".")
  const ext = dot !== -1 ? path.slice(dot).toLowerCase() : ""
  return MIME_MAP[ext] ?? "application/octet-stream"
}

// ─── Upload ─────────────────────────────────────────────────────────────────────

export async function upload(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!
  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }

  applyCorsHeaders(ctx.res, bucket)
  const objectPath = routeName(ctx)
  if (objectPath === null) return
  const jwt = callerOf(ctx)

  const contentType = inferMime(objectPath, ctx.req.headers["content-type"] ?? "")
  const body = await readUploadBody(ctx, bucket)
  if (body === null) return
  // Type, size and quota, read once the body is in, since a folder's empty placeholder is exempt from the type rule.
  const refusal = await uploadRefusal(bucket, { objectPath, contentType, bodyLength: body.length })
  if (refusal) {
    sendJson(ctx.res, refusal.status, refusal.body)
    return
  }

  const write: db.ObjectWrite = { bucketId, name: objectPath, metadata: { mimetype: contentType, size: body.length } }
  await writeObject(ctx, jwt, write, { body, contentType })
}

/**
 * The upload's bytes, or null once it has answered 413: from Content-Length before any of the body
 * is read, else as soon as the body passes the limit. An oversized upload was read whole first.
 */
async function readUploadBody(ctx: RequestContext, bucket: db.BucketRow): Promise<Buffer | null> {
  const declared = Number(ctx.req.headers["content-length"] ?? Number.NaN)
  const early = Number.isFinite(declared) ? validateFileSize(bucket, declared) : null
  if (early !== null) return refuseUnread(ctx, early)
  const body = await readBodyUpTo(ctx.req, getEffectiveMaxUploadSize(bucket))
  return body ?? refuseUnread(ctx, oversizeRefusal(bucket))
}

/** Answers `refusal` to an upload whose body is left unread, so the connection cannot carry another request. */
function refuseUnread(ctx: RequestContext, refusal: { status: number; body: { error: string } }): null {
  ctx.res.setHeader("Connection", "close")
  sendJson(ctx.res, refusal.status, refusal.body)
  return null
}

/**
 * Write an upload the bucket's limits accept. The bucket's `create` rule decides a new object and
 * its `update` rule an overwrite, both by the database, before any bytes are stored.
 */
async function writeObject(
  ctx: RequestContext,
  jwt: JwtPayload,
  write: db.ObjectWrite,
  bytes: { body: Buffer; contentType: string },
): Promise<void> {
  const { bucketId, name: objectPath } = write
  const upsert = ctx.req.headers["x-upsert"] === "true"
  // What the write would be if it were made now: only "written" goes on to store any bytes.
  const wouldBe = await refusingWhenUngranted(ctx, () => db.checkUploadAs(jwt, write, upsert))
  if (wouldBe === undefined) return
  if (wouldBe !== "written") {
    sendWriteOutcome(ctx, jwt, { outcome: wouldBe }, { bucketId, objectPath, upsert })
    return
  }

  const committed = await storeAndCommit(ctx, jwt, write, upsert, bytes)
  if (committed !== undefined) sendWriteOutcome(ctx, jwt, committed, { bucketId, objectPath, upsert })
}

/**
 * Store the bytes under a fresh version, with no transaction open, then record the row.
 *
 * Nothing the database holds is locked while the bytes travel, so a slow upload does not hold a
 * pooled connection. The bytes being served are never touched: these go alongside them, the row
 * is switched to them on commit, and the replaced version is deleted after. Whatever fails, the
 * bytes just stored are deleted, so a failed upload leaves nothing behind.
 */
async function storeAndCommit(
  ctx: RequestContext,
  jwt: JwtPayload,
  write: db.ObjectWrite,
  upsert: boolean,
  file: { body: Buffer; contentType: string },
): Promise<db.CommittedWrite | undefined> {
  const version = randomUUID()
  const key = store.objectKey(write.name, version)
  let committed: db.CommittedWrite | undefined
  try {
    await store.putObject(write.bucketId, key, file.body, file.contentType)
    committed = await refusingWhenUngranted(ctx, () => db.commitUploadAs(jwt, write, upsert, version))
  } catch (err) {
    await discard(write.bucketId, [{ name: write.name, version }])
    throw err
  }
  if (committed?.outcome !== "written") {
    await discard(write.bucketId, [{ name: write.name, version }])
  } else if (committed.replaced !== null) {
    await discard(write.bucketId, [committed.replaced])
  }
  return committed
}

/**
 * Delete stored bytes no row points at any more, best effort.
 *
 * A failure here leaves an orphan in S3 and is logged; it never fails the request, because the
 * request has already happened and nothing reads bytes no row names.
 */
async function discard(bucketId: string, objects: db.StoredObject[]): Promise<void> {
  const keys = objects.map((o) => store.objectKey(o.name, o.version))
  await store.deleteObjects(bucketId, keys).catch((err: unknown) => {
    console.error(`[storage] could not delete ${keys.length} stored object(s) in ${bucketId}:`, err)
  })
}

// ─── Caller-scoped writes ───────────────────────────────────────────────────────

/**
 * The caller's JWT. Every route that writes, deletes or lists is registered with `requireAuth`, so
 * the router has already answered 401 for a request without one; reaching here without one is a
 * routing mistake, not a caller's.
 */
function callerOf(ctx: RequestContext): JwtPayload {
  if (!ctx.jwt) throw new Error(`${ctx.req.method} ${ctx.url.pathname} must be registered with requireAuth`)
  return ctx.jwt
}

function sendWriteOutcome(
  ctx: RequestContext,
  jwt: JwtPayload,
  committed: db.CommittedWrite,
  target: { bucketId: string; objectPath: string; upsert: boolean },
): void {
  switch (committed.outcome) {
    case "written":
      sendJson(ctx.res, 200, { Key: `${target.bucketId}/${target.objectPath}` })
      return
    case "exists":
      sendJson(ctx.res, 409, { error: "Object already exists. Use x-upsert: true to overwrite." })
      return
    case "refused":
      refuse(ctx, jwt, target.upsert ? "overwrite this file" : "upload to this bucket")
      return
    case "over_quota":
      sendJson(ctx.res, 507, quotaExceededBody(committed.usage, committed.quota))
      return
  }
}

/**
 * Refuse a write the bucket's rule did not allow.
 *
 * 401 for the anon key, which has no user behind it, because signing in is what would change the
 * answer. 403 for a signed-in caller, for whom it would not.
 */
function refuse(ctx: RequestContext, jwt: JwtPayload, action: string): void {
  if (jwt.sub === undefined) {
    sendJson(ctx.res, 401, { error: `Sign in to ${action}` })
  } else {
    sendJson(ctx.res, 403, { error: `You do not have permission to ${action}` })
  }
}

/**
 * Run a caller-scoped database call, answering for a caller the database cannot act as.
 *
 * A database that predates the grants is refused with an explanation in the log, not a 500 naming a
 * Postgres table, because that state is an unfinished upgrade and `supatype push` is the fix. A role
 * the gateway does not issue is refused outright. Returns undefined once it has answered.
 */
async function refusingWhenUngranted<T>(ctx: RequestContext, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof db.MissingGrant) {
      db.reportMissingGrant(err)
      sendJson(ctx.res, 403, { error: "Storage is not configured for this request yet" })
      return undefined
    }
    if (err instanceof db.UnknownRole) {
      sendJson(ctx.res, 403, { error: "You do not have permission to do that" })
      return undefined
    }
    throw err
  }
}

// ─── Object names ───────────────────────────────────────────────────────────────

/**
 * Each of `sent` as an object name (object-names.ts), or null once the request has answered 400
 * naming the first one refused, as the client sent it.
 */
function namesOrRefuse(ctx: RequestContext, sent: readonly string[]): string[] | null {
  const names: string[] = []
  for (const one of sent) {
    const name = objectName(one)
    if (name === null) {
      sendJson(ctx.res, 400, { error: refusedName(one) })
      return null
    }
    names.push(name)
  }
  return names
}

/** The object a route names, already decoded by the router, or null once it has answered 400. */
function routeName(ctx: RequestContext): string | null {
  return namesOrRefuse(ctx, [ctx.params["wildcard"]!])?.[0] ?? null
}

// ─── Download (public bucket) ───────────────────────────────────────────────────

export async function downloadPublic(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!

  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }

  // Apply bucket-specific CORS headers (task 46)
  applyCorsHeaders(ctx.res, bucket)

  // Before the name, so a request with no access learns nothing about which names would be taken.
  if (!servesAnonymously(bucket)) {
    sendJson(ctx.res, 403, { error: "Bucket is not public" })
    return
  }

  const objectPath = routeName(ctx)
  if (objectPath !== null) await serveObject(ctx, bucketId, objectPath, { kind: "shared" })
}

// ─── Download (authenticated) ───────────────────────────────────────────────────

export async function downloadAuthenticated(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!
  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }

  // Apply bucket-specific CORS headers (task 46)
  applyCorsHeaders(ctx.res, bucket)
  const objectPath = routeName(ctx)
  if (objectPath === null) return

  // ── Access control (task 44) ────────────────────────────────────────────────
  const access = await checkReadAccess(bucket, objectPath, ctx.jwt)
  if (!access.allowed) {
    sendJson(ctx.res, access.status, { error: access.error })
    return
  }

  await serveObject(ctx, bucketId, objectPath, { kind: "none" })
}

// ─── Download (signed URL) ──────────────────────────────────────────────────────

export async function downloadSigned(ctx: RequestContext): Promise<void> {
  const token = ctx.url.searchParams.get("token")
  if (!token) {
    sendJson(ctx.res, 400, { error: "Missing token parameter" })
    return
  }
  // A token signed for a name the service refuses still names no object of its own.
  const objectPath = routeName(ctx)
  if (objectPath === null) return
  const signed = await signedBucket(ctx, token, objectPath)
  if (!signed) return

  // No CORS for private bucket signed URLs (task 46)
  applyCorsHeaders(ctx.res, signed.bucket)

  await serveObject(ctx, signed.bucket.id, objectPath, { kind: "until", expiresAt: signed.expiresAt })
}

/**
 * The bucket a signed download names and when its token expires (Unix seconds), once `token` is
 * checked against the bucket and `objectPath`, the name it serves, or null once it has answered:
 * 404 for no bucket, 403 for a bad token. The name served is the one createSignedUrl signs, so the
 * two can never differ: a token checked against the name as sent ("/x") served another ("x"). Only
 * this service's own HMAC token (task 45). Anything else used to be passed through "for S3 to
 * validate", but the object was then fetched with the service's own credentials, so nothing
 * validated it and `?token=x` read any private object with no session at all.
 */
async function signedBucket(
  ctx: RequestContext,
  token: string,
  objectPath: string,
): Promise<{ bucket: db.BucketRow; expiresAt: number } | null> {
  const bucket = await db.getBucket(ctx.params["bucket"]!)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return null
  }
  const payload = verifySignedToken(token, bucket.id, objectPath)
  if (!payload) {
    sendJson(ctx.res, 403, { error: "Invalid or expired signed URL" })
    return null
  }
  return { bucket, expiresAt: payload.exp }
}

// ─── Create signed URL ──────────────────────────────────────────────────────────

export async function createSignedUrl(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!
  const expiresIn = await signingExpiry(ctx)
  if (expiresIn === null) return

  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }
  const objectPath = routeName(ctx)
  if (objectPath === null) return

  // ── Access control: check read permission before signing (task 44) ──────────
  const access = await checkReadAccess(bucket, objectPath, ctx.jwt)
  if (!access.allowed) {
    sendJson(ctx.res, access.status, { error: access.error })
    return
  }

  // Reached by a caller who may read the object, so whether it exists is theirs to know.
  if (!(await db.objectExists(bucketId, objectPath))) {
    sendJson(ctx.res, 404, { error: "Object not found" })
    return
  }

  sendJson(ctx.res, 200, { signedURL: signedUrlFor(bucketId, objectPath, expiresIn) })
}

/** The life a signing request asks for, or null once it has answered 400 for one out of range. */
async function signingExpiry(ctx: RequestContext): Promise<number | null> {
  const body = await readShapedJson(ctx.req, { expiresIn: optional(isNumber) })
  const expiresIn = body.expiresIn ?? config.defaultSignedUrlExpiry
  if (expiresIn < 1 || expiresIn > config.maxSignedUrlExpiry) {
    sendJson(ctx.res, 400, { error: `expiresIn must be between 1 and ${config.maxSignedUrlExpiry} seconds` })
    return null
  }
  return expiresIn
}

/**
 * This service's HMAC-signed URL for an object (task 45), served through this service, which
 * resolves the object's live version when the URL is used. A public bucket used to get an S3
 * presigned URL to one version's key, which stopped working once the object was overwritten and
 * its old version deleted. The name is encoded again per segment: put back as decoded, a name
 * holding `?` or `#` cut the URL short and the token with it.
 */
function signedUrlFor(bucketId: string, objectPath: string, expiresIn: number): string {
  const token = createSignedToken(bucketId, objectPath, expiresIn)
  const urlPath = [bucketId, ...objectPath.split("/")].map(encodeURIComponent).join("/")
  return `/object/sign/${urlPath}?token=${token}`
}

// ─── Remove objects ─────────────────────────────────────────────────────────────

export async function removeObjects(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!
  const { prefixes } = await readShapedJson(ctx.req, { prefixes: optional(isUnknown) })
  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }

  const jwt = callerOf(ctx)

  if (!Array.isArray(prefixes) || !prefixes.every(isString) || prefixes.length === 0) {
    sendJson(ctx.res, 400, { error: "prefixes array is required" })
    return
  }
  // Every name before anything is deleted: one refused name refuses the whole remove.
  const names = namesOrRefuse(ctx, prefixes)
  if (names === null) return

  // The rows first, as the caller, so the bucket's `delete` rule decides; then the bytes, for only
  // the objects Postgres deleted. The response lists those and no others, so an object the caller
  // may not delete is left in place and simply absent from the answer.
  const deleted = await refusingWhenUngranted(ctx, () => db.deleteObjectsAs(jwt, bucketId, names))
  if (deleted === undefined) return
  await discard(bucketId, deleted)

  sendJson(ctx.res, 200, deleted.map(({ name }) => ({ name, bucket_id: bucketId })))
}

// ─── List objects ───────────────────────────────────────────────────────────────

const LIST_REQUEST = {
  prefix: optional(isString),
  limit: optional(isNumber),
  offset: optional(isNumber),
  search: optional(isString),
} as const

/**
 * A folder's direct children: its subfolders, then its objects, named relative to it, optionally
 * searched by name, a page at a time, with how many match in X-Total-Count. It used to answer every
 * object whose name began with the prefix, so a folder view listed the whole tree beneath it.
 */
export async function listObjects(ctx: RequestContext): Promise<void> {
  const bucketId = ctx.params["bucket"]!
  const body = await readShapedJson(ctx.req, LIST_REQUEST)
  const bucket = await db.getBucket(bucketId)
  if (!bucket) {
    sendJson(ctx.res, 404, { error: "Bucket not found" })
    return
  }
  const folder = folderOf(body.prefix ?? "")
  if (folder === null) {
    sendJson(ctx.res, 400, { error: refusedName(body.prefix ?? "") })
    return
  }
  const query = { folder, search: body.search ?? "", limit: body.limit ?? 100, offset: body.offset ?? 0 }

  // As the caller, so the list holds only what their read rule allows. It used to run on the
  // service's connection after a check that asked about the prefix as if it were an object, found
  // none, and allowed the call, so any signed-in user listed every name in a private bucket.
  const listed = await refusingWhenUngranted(ctx, () => db.listFolderAs(callerOf(ctx), bucketId, query))
  if (listed === undefined) return

  ctx.res.setHeader("X-Total-Count", String(listed.total))
  sendJson(ctx.res, 200, listed.entries.map(listedObject))
}

/**
 * One list entry, as `StorageObject` in @supatype/client declares it: the row, with the size and
 * content type its metadata records lifted out, or null where the metadata does not hold them (a
 * folder holds none).
 */
function listedObject(row: db.FolderEntryRow): db.FolderEntryRow & { size: number | null; mimetype: string | null } {
  const size = row.metadata?.["size"]
  const mimetype = row.metadata?.["mimetype"]
  return { ...row, size: isNumber(size) ? size : null, mimetype: isString(mimetype) ? mimetype : null }
}

// ─── Shared: serve an object with optional transforms ───────────────────────────

/**
 * Does this error mean the object is not there?
 *
 * Read from the error's name and HTTP status, not from its prose. This used to match the *message*
 * against "NoSuchKey", "not found" and "NotFound", and the SDK's message is "The specified key does
 * not exist.", which contains none of them: the name carries `NoSuchKey`. So every request for a
 * missing object in a public bucket answered 500, and a broken image URL looked like a server
 * fault to every cache and CDN in front of it.
 */
function isMissingObject(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false
  const { name } = err as { name?: unknown }
  if (name === "NoSuchKey" || name === "NotFound" || name === "NoSuchBucket") return true
  const { $metadata } = err as { $metadata?: { httpStatusCode?: number } }
  return $metadata?.httpStatusCode === 404
}

/**
 * How a download may be cached, chosen by the route that let the caller read it.
 *
 * `shared`: a public bucket, which serves the same bytes to anyone, so any cache may keep them.
 * `none`: a read the caller's own session allowed. Every download used to be marked `public`, so a
 * shared cache or CDN in front of the service could keep a private file and serve it to anyone.
 * `until`: a signed link, readable by anyone holding it until `expiresAt` (Unix seconds), so no
 * cache keeps the bytes past the moment the link stops working.
 */
type CachePolicy = { kind: "shared" } | { kind: "none" } | { kind: "until"; expiresAt: number }

/** How long a plain download may be kept, where its cache policy lets it be kept at all. */
const DOWNLOAD_MAX_AGE = 3600

/** The Cache-Control header for `policy`, on a response otherwise kept for `maxAge` seconds. */
function cacheControl(policy: CachePolicy, maxAge: number): string {
  switch (policy.kind) {
    case "shared":
      return `public, max-age=${maxAge}`
    case "none":
      return "private, no-store"
    case "until": {
      const left = Math.max(0, policy.expiresAt - Math.floor(Date.now() / 1000))
      return `public, max-age=${Math.min(left, maxAge)}`
    }
  }
}

async function serveObject(ctx: RequestContext, bucketId: string, objectPath: string, cache: CachePolicy): Promise<void> {
  // Touches last_accessed_at, and says which stored version is live. No row is a missing object,
  // which used to be found out only by asking S3 for a key named after the path.
  const stored = await db.touchObject(bucketId, objectPath)
  if (!stored) {
    sendJson(ctx.res, 404, { error: "Object not found" })
    return
  }
  try {
    const obj = await store.getObject(bucketId, store.objectKey(stored.name, stored.version))
    await sendObject(ctx, obj, objectPath, cache)
  } catch (err) {
    sendServeFailure(ctx, err)
  }
}

/** The object's bytes, or the image transform the request asks for, under `cache`. */
async function sendObject(
  ctx: RequestContext,
  obj: StoredBytes,
  objectPath: string,
  cache: CachePolicy,
): Promise<void> {
  const transformOpts = parseTransformParams(ctx.url.searchParams)
  const served = transformOpts && obj.contentType.startsWith("image/")
    ? { ...(await transformImage(obj.body, transformOpts)), maxAge: config.transformCacheTtl }
    : { buffer: obj.body, contentType: obj.contentType, maxAge: DOWNLOAD_MAX_AGE }
  ctx.res.writeHead(200, objectDownloadHeaders({
    contentType: served.contentType,
    length: served.buffer.length,
    cacheControl: cacheControl(cache, served.maxAge),
    objectPath,
  }))
  ctx.res.end(served.buffer)
}

/** Answers a failure to serve an object the request may read, or rethrows one it cannot place. */
function sendServeFailure(ctx: RequestContext, err: unknown): void {
  if (isMissingObject(err)) {
    sendJson(ctx.res, 404, { error: "Object not found" })
  } else if (err instanceof UnrenderableImageError) {
    // An empty or non-image object asked for a transform: the request is wrong, the server is
    // not. Supabase answers this 400 with the same message.
    sendJson(ctx.res, 400, { error: err.message })
  } else {
    throw err
  }
}
