import { createHmac, randomUUID } from "node:crypto"
import pg from "pg"

/** The role the suites connect as: one that bypasses row rules, as a project's own role does. */
export const DB_URL = process.env["SUPATYPE_SERVER_TEST_DB_URL"] ?? ""
/** PostgREST over the same database, for the parity suite. */
export const POSTGREST_URL = process.env["SUPATYPE_SERVER_TEST_POSTGREST_URL"] ?? ""
export const HAS_DB = DB_URL !== ""

/** The project's signing secret in these tests. PostgREST is started with the same one. */
export const SECRET = "server-client-tests-secret-0123456789abcdef"
export const API_URL = "http://project.test"
export const ANON_KEY = "anon-key"

function part(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url")
}

/** An HS256 token with `claims`, signed with `secret`, valid for an hour unless the claims say otherwise. */
export function signToken(claims: Record<string, unknown>, secret = SECRET): string {
  const now = Math.floor(Date.now() / 1000)
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ exp: now + 3600, iat: now, ...claims })}`
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`
}

/** A signed-in user's token. */
export function userToken(sub: string): string {
  return signToken({ sub, role: "authenticated", aud: "authenticated" })
}

export function newUser(): string {
  return randomUUID()
}

/** Whether `token` carries a valid signature by {@link SECRET} and has not expired. */
function validToken(token: string): boolean {
  const [header, payload, signature] = token.split(".")
  if (header === undefined || payload === undefined || signature === undefined) return false
  const expected = createHmac("sha256", SECRET).update(`${header}.${payload}`).digest("base64url")
  const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
  const exp = typeof claims === "object" && claims !== null && "exp" in claims ? claims.exp : 0
  return signature === expected && typeof exp === "number" && exp > Date.now() / 1000
}

/**
 * The project's auth server, as far as `asUser` asks it: `/auth/v1/user` answers 200 for a valid
 * token and 401 otherwise, and the project publishes no asymmetric keys. Counts what it was asked.
 */
export function fakeAuthServer(): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = []
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    asked.push(new URL(url).pathname)
    if (url.endsWith("/auth/v1/.well-known/jwks.json")) return Response.json({ keys: [] })
    if (!url.endsWith("/auth/v1/user")) return new Response("not found", { status: 404 })
    const authorization = new Headers(init?.headers).get("Authorization") ?? ""
    const ok = validToken(authorization.replace(/^Bearer /, ""))
    return ok ? Response.json({ id: "user" }) : Response.json({ code: 401, msg: "invalid JWT" }, { status: 401 })
  }
  return { fetch: answer, asked }
}

/** A connection of the suites' own, for arranging rows and reading what was really stored. */
export async function withAdmin<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: DB_URL })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}
