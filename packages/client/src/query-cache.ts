import type { QueryResult } from "./types.js"
import { sha256Hex } from "./sha256-hex.js"
import { bearerToken } from "./query.js"
import { decodeJwtPayload } from "./jwt.js"

export interface QueryCacheOptions {
  /** Client-side TTL in milliseconds. */
  ttl: number
  /** When true, send `X-Supatype-Cache: max-age=N` for server-side Valkey caching. */
  server?: boolean | undefined
  /** When true (with server), request shared public cache scope when allowed for the table. */
  public?: boolean | undefined
  /** Optional manual cache partition key. */
  key?: string | undefined
}

/** HIT, MISS and BYPASS come from the server cache; CLIENT is an answer from this client's own memory cache. */
export type CacheStatus = "HIT" | "MISS" | "BYPASS" | "CLIENT" | undefined

interface CacheEntry<T> {
  result: QueryResult<T>
  expiresAt: number
}

const DEFAULT_MAX_ENTRIES = 256

/**
 * Standard token-refresh time claims left out of the identity key so a refreshed token for the
 * same caller reuses entries. Every other claim, including `app_metadata.tenant` and custom
 * claims an access rule can read, participates in the key.
 */
const VOLATILE_TIME_CLAIMS = new Set(["exp", "iat", "nbf"])

/** A JSON object with keys sorted, so equal entries serialize the same way at every depth. */
function canonicalEntries(entries: Array<[string, unknown]>): string {
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${sorted.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`
}

/** JSON with object keys sorted at every depth, so equal claims serialize the same way. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (value !== null && typeof value === "object") return canonicalEntries(Object.entries(value))
  return JSON.stringify(value) ?? "null"
}

/** Fingerprint of all non-volatile claims, or undefined when the token has no readable subject. */
function claimsFingerprint(token: string): string | undefined {
  const parts = token.split(".")
  if (parts.length !== 3) return undefined
  const payload = decodeJwtPayload(parts[1] ?? "")
  const sub = payload?.["sub"]
  if (!payload || typeof sub !== "string" || sub.trim() === "") return undefined
  const stable = Object.entries(payload).filter(([key]) => !VOLATILE_TIME_CLAIMS.has(key))
  return `claims:${sha256Hex(canonicalEntries(stable))}`
}

/**
 * The boundary between the cache's stored results and the type a reader asks for.
 *
 * Nothing about a stored result can be checked against `T`: the cache holds whatever `set` was
 * given. A key names one request (method, URL, select, identity), so the reader of a key is the
 * request that stored it, and `T` is that request's own claim about its rows.
 */
function isResultFor<T>(result: QueryResult<unknown>): result is QueryResult<T> {
  return result.error === null
}

/**
 * Auth component for cache keys, mirrors server IdentityForCache.
 *
 * The user scope includes every claim an access rule can read, so two sessions for the same
 * subject with different tenant or custom claims do not share entries. The client cannot verify
 * the token signature; the server does. Public scope is a shared entry and is only safe when the
 * server allows public caching for the table, which push enforces by refusing it on
 * caller-varying and tenanted models.
 */
export function identityFingerprint(
  headers: Record<string, string>,
  scope: "public" | "user",
): string {
  if (scope === "public") return "global"
  const token = bearerToken(headers)
  if (!token) return "anon"
  return claimsFingerprint(token) ?? sha256Hex(token).slice(0, 16)
}

export function buildCacheKey(
  method: string,
  url: string,
  headers: Record<string, string>,
  options?: { partition?: string | undefined; public?: boolean | undefined },
): string {
  const scope = options?.public === true ? "public" : "user"
  const parts = [method, url, identityFingerprint(headers, scope)]
  if (options?.partition) parts.push(options.partition)
  return sha256Hex(parts.join("\0"))
}

export class QueryCache {
  private readonly maxEntries: number
  private readonly store = new Map<string, CacheEntry<unknown>>()

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = maxEntries
  }

  get<T>(key: string): QueryResult<T> | null {
    const entry = this.store.get(key)
    if (!entry) return null
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key)
      return null
    }
    return isResultFor<T>(entry.result) ? entry.result : null
  }

  set<T>(key: string, result: QueryResult<T>, ttlMs: number): void {
    if (ttlMs <= 0 || result.error !== null) return
    if (this.store.size >= this.maxEntries) {
      const first = this.store.keys().next().value
      if (first !== undefined) this.store.delete(first)
    }
    this.store.set(key, {
      result: result as QueryResult<unknown>,
      expiresAt: Date.now() + ttlMs,
    })
  }

  clear(): void {
    this.store.clear()
  }
}

/** Shared in-memory cache for table GET queries. */
export const defaultQueryCache = new QueryCache()
