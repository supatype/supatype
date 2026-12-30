/** What the session-refresh suites share: a session, a token answer, shared storage and Web Locks. */

import type { AuthStorage, Session } from "../../src/types.js"

export const AUTH_URL = "http://localhost:18473/auth/v1"
export const HEADERS = { apikey: "anon" }
export const STORAGE_KEY = "supatype.auth.session"

export const userNamed = (id = "user-1"): Session["user"] => ({
  id,
  email: `${id}@b.com`,
  role: "authenticated",
  appMetadata: {},
  userMetadata: {},
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
})

export const seconds = (): number => Math.floor(Date.now() / 1000)

export const sessionExpiringIn = (ttl: number, name = "1", userId = "user-1"): Session => ({
  accessToken: `access-${name}`,
  refreshToken: `refresh-${name}`,
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: seconds() + ttl,
  user: userNamed(userId),
})

/** A token answer from a server whose clock is `serverNow`. */
export const tokens = (name: string, ttl = 3600, userId = "user-1", serverNow = seconds()): Response =>
  new Response(
    JSON.stringify({
      access_token: `access-${name}`,
      refresh_token: `refresh-${name}`,
      expires_in: ttl,
      expires_at: serverNow + ttl,
      user: userNamed(userId),
    }),
  )

export const offline = (): Promise<Response> => Promise.reject(new TypeError("fetch failed"))

export function sharedStorage(initial?: Session): AuthStorage & { stored: () => string } {
  const items = new Map<string, string>()
  if (initial !== undefined) items.set(STORAGE_KEY, JSON.stringify(initial))
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    stored: () => [...items.values()].join(),
  }
}

/** One lock per name, as `navigator.locks` gives the tabs of one origin. Node 22 has none. */
export function fakeLocks() {
  const tails = new Map<string, Promise<unknown>>()
  return {
    request: <T>(name: string, _options: object, task: () => Promise<T>): Promise<T> => {
      const run = (tails.get(name) ?? Promise.resolve()).then(task, task)
      tails.set(name, run.catch(() => undefined))
      return run
    },
  }
}
