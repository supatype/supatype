/**
 * The signature that proves a call to an internal route is the platform's, and the check of it.
 *
 *   X-Supatype-Worker-Signature: v1.<unix seconds>.<nonce>.<signature>
 *
 * The nonce is 16 random bytes and the signature an HMAC-SHA256 under the project's worker secret,
 * both in lowercase hex. What is signed is these, joined by newlines:
 *
 *   supatype-worker-call-v1, seconds, nonce, METHOD, path, query
 *
 * The path is the escaped one the request line carries, and the query is without its `?`, empty when
 * there is none. The body is NOT signed, because bodies stream: a signature says who makes the call
 * and to which address, never what is in the body.
 *
 * The secret itself is never sent. A signature is accepted once, within {@link WINDOW_SECONDS} of its
 * time, for the one address, so function code that sees one as it arrives has nothing it can use
 * again. The server signs in internal/workerauth and the control plane in worker-secret.ts; the tests
 * of all three hold the same example.
 *
 * Function code shares this process, so the check calls only what was bound when this module was
 * evaluated and reads strings and typed arrays by index (see internal-gate.ts).
 */

import { type ByteSource, DIGEST_BYTES, hmacSha256 } from "./sha256.ts"
import { makeUsedNonces, NONCE_WORDS } from "./used-nonces.ts"

export const SIGNATURE_HEADER = "x-supatype-worker-signature"
const DOMAIN = "supatype-worker-call-v1"
/** How far the caller's clock may be from this one, either way. */
export const WINDOW_SECONDS = 60

const apply = Reflect.apply
const Words = Uint32Array
const charCodeAt = String.prototype.charCodeAt
const clock = Date.now.bind(Date)

/** The one form a signature has: `0` stands for a digit, `f` for a lowercase hex digit. */
const FORM = `v1.${"0".repeat(10)}.${"f".repeat(32)}.${"f".repeat(64)}`
const SECONDS_AT = 3
const NONCE_AT = 14
const SIGNATURE_AT = 47

/** What a signature is for: the request line of the call. */
export interface SignedCall {
  method: string
  path: string
  query: string
}

const isDigit = (c: string): boolean => c >= "0" && c <= "9"

/** Whether `c` is what `form` stands for. */
function fits(c: string, form: string): boolean {
  if (form === "0") return isDigit(c)
  if (form === "f") return isDigit(c) || (c >= "a" && c <= "f")
  return c === form
}

function wellFormed(header: string): boolean {
  if (header.length !== FORM.length) return false
  for (let i = 0; i < FORM.length; i++) if (!fits(header[i]!, FORM[i]!)) return false
  return true
}

const codeAt = (text: string, i: number): number => apply(charCodeAt, text, [i])

/** The number that `count` digits of `text` from `from` spell, in `base` 10 or 16. */
function numberAt(text: string, from: number, count: number, base: number): number {
  let value = 0
  for (let i = from; i < from + count; i++) value = value * base + codeAt(text, i) - (isDigit(text[i]!) ? 48 : 87)
  return value
}

function slice(text: string, from: number, to: number): string {
  let part = ""
  for (let i = from; i < to; i++) part += text[i]
  return part
}

/** The text a signature covers, its time and nonce as the header spells them. */
function signedText(header: string, call: SignedCall): ByteSource {
  const seconds = slice(header, SECONDS_AT, NONCE_AT - 1)
  const nonce = slice(header, NONCE_AT, SIGNATURE_AT - 1)
  const text = `${DOMAIN}\n${seconds}\n${nonce}\n${call.method}\n${call.path}\n${call.query}`
  return { size: text.length, at: (i) => codeAt(text, i) }
}

/** Whether the header ends in `expected`, in time that does not depend on where they differ. */
function carries(header: string, expected: Uint8Array): boolean {
  let difference = 0
  for (let i = 0; i < DIGEST_BYTES; i++) difference |= numberAt(header, SIGNATURE_AT + i * 2, 2, 16) ^ expected[i]!
  return difference === 0
}

function nonceOf(header: string): Uint32Array {
  const nonce = new Words(NONCE_WORDS)
  for (let i = 0; i < NONCE_WORDS; i++) nonce[i] = numberAt(header, NONCE_AT + i * 8, 8, 16)
  return nonce
}

/** Whether the header proves the call, using it up. */
export type VerifyCall = (header: string | null, call: SignedCall) => boolean

/** The check under `secret`, which only the function returned holds. Make it before any function code is imported. */
export function makeCallVerifier(secret: Uint8Array, millisecondsNow: () => number = clock): VerifyCall {
  const hmac = hmacSha256(secret)
  const claim = makeUsedNonces()
  return (header, call) => {
    if (header === null || !wellFormed(header)) return false
    const milliseconds = millisecondsNow()
    const now = (milliseconds - (milliseconds % 1000)) / 1000
    const signedAt = numberAt(header, SECONDS_AT, 10, 10)
    if (signedAt < now - WINDOW_SECONDS || signedAt > now + WINDOW_SECONDS) return false
    if (!carries(header, hmac(signedText(header, call)))) return false
    return claim(nonceOf(header), signedAt + WINDOW_SECONDS, now)
  }
}
