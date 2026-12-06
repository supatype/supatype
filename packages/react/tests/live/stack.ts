import { createClient, type AnyClient, type AnyDatabase, type Session } from "@supatype/client"

/** The three people the masking suite signs in: two people and an admin, with the token and row id of each. */
export type Person = "a" | "b" | "admin"

export interface LiveStack {
  baseUrl: string
  anonKey: string
  tokens: Record<Person, string>
  ids: Record<Person, string>
  /** The name the form check gives person `a`, so the suite that started this run can look for it in the database. */
  renamed: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stringAt(from: unknown, key: string): string {
  const value = isRecord(from) ? from[key] : undefined
  if (typeof value !== "string" || value === "") throw new Error(`SUPATYPE_WITHHELD_STACK has no "${key}"`)
  return value
}

function perPerson(from: unknown, key: string): Record<Person, string> {
  const group = isRecord(from) ? from[key] : undefined
  return { a: stringAt(group, "a"), b: stringAt(group, "b"), admin: stringAt(group, "admin") }
}

/** The stack the run is against, from the JSON the masking suite puts in `SUPATYPE_WITHHELD_STACK`. */
export function liveStack(): LiveStack {
  const raw = process.env["SUPATYPE_WITHHELD_STACK"]
  if (raw === undefined || raw === "") throw new Error("SUPATYPE_WITHHELD_STACK is not set: these checks run from the masking suite")
  const parsed: unknown = JSON.parse(raw)
  return {
    baseUrl: stringAt(parsed, "baseUrl"),
    anonKey: stringAt(parsed, "anonKey"),
    tokens: perPerson(parsed, "tokens"),
    ids: perPerson(parsed, "ids"),
    renamed: stringAt(parsed, "renamed"),
  }
}

function sessionFor(token: string, id: string): Session {
  return {
    accessToken: token,
    tokenType: "bearer",
    expiresIn: 3600,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    refreshToken: "",
    user: { id, appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" },
  }
}

/** A real client for the stack, signed in as `who`. */
export function clientFor(stack: LiveStack, who: Person): AnyClient {
  return createClient<AnyDatabase>({
    url: stack.baseUrl,
    anonKey: stack.anonKey,
    retry: false,
    initialSession: sessionFor(stack.tokens[who], stack.ids[who]),
    auth: { persistSession: false, detectSessionInUrl: false },
  })
}
