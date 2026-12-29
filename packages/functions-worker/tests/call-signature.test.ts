/**
 * The signature check by itself, against a clock the test sets. tests/internal-gate.test.ts checks it
 * through the real worker.
 */

import { makeCallVerifier, type SignedCall, WINDOW_SECONDS } from "../call-signature.ts"
import { makeUsedNonces } from "../used-nonces.ts"
import { expectEqual, signature, type Signing } from "./worker-harness.ts"

/**
 * One signed call, held by the tests of every side that signs or checks one: this, the server's
 * internal/workerauth and the control plane's worker-secret.test.ts. Change it in all three.
 */
const EXAMPLE = {
  secret: "shared-example-worker-secret",
  seconds: 1767225600,
  call: { method: "POST", path: "/functions/v1/hooks/on%20post", query: "a=1&b=two%20words" },
  header: "v1.1767225600.000102030405060708090a0b0c0d0e0f.259fcb5d5ca68697074923110272378e68e98e48db2fa61b6ecdeb2f3b66df28",
}

const verifierAt = (seconds: () => number, secret = EXAMPLE.secret) =>
  makeCallVerifier(new TextEncoder().encode(secret), () => seconds() * 1000 + 999)

const sign = (call: SignedCall, signing: Signing = {}): Promise<string> =>
  signature(call.method, `http://worker${call.path}${call.query === "" ? "" : `?${call.query}`}`, { secret: EXAMPLE.secret, seconds: EXAMPLE.seconds, ...signing })

Deno.test("the example every side holds is accepted, once", async () => {
  const verify = verifierAt(() => EXAMPLE.seconds)
  expectEqual(await sign(EXAMPLE.call, { nonce: "000102030405060708090a0b0c0d0e0f" }), EXAMPLE.header, "the test's own signer")
  expectEqual(verify(EXAMPLE.header, EXAMPLE.call), true, "the first time")
  expectEqual(verify(EXAMPLE.header, EXAMPLE.call), false, "again")
})

Deno.test("a signature is good within the window either way, and not a second past it", async () => {
  for (const [offset, accepted] of [[0, true], [WINDOW_SECONDS, true], [WINDOW_SECONDS + 1, false], [-WINDOW_SECONDS, true], [-WINDOW_SECONDS - 1, false]] as const) {
    const verify = verifierAt(() => EXAMPLE.seconds + offset)
    expectEqual(verify(await sign(EXAMPLE.call), EXAMPLE.call), accepted, `${offset} seconds after it was signed`)
  }
})

Deno.test("a used nonce is refused for as long as its signature could be accepted", async () => {
  let now = EXAMPLE.seconds - WINDOW_SECONDS
  const verify = verifierAt(() => now)
  const header = await sign(EXAMPLE.call)
  expectEqual(verify(header, EXAMPLE.call), true, "at the first second it is good")
  for (; now <= EXAMPLE.seconds + WINDOW_SECONDS; now++) expectEqual(verify(header, EXAMPLE.call), false, `replayed at ${now}`)
})

Deno.test("a nonce from a caller whose clock is ahead is kept until its signature expires, through a clear-out", async () => {
  let now = EXAMPLE.seconds - WINDOW_SECONDS
  const verify = verifierAt(() => now)
  const header = await sign(EXAMPLE.call)
  expectEqual(verify(header, EXAMPLE.call), true, "the first time")
  now = EXAMPLE.seconds + 1
  // Enough calls that the record is gone through and what has expired is dropped.
  for (let n = 0; n < 600; n++) expectEqual(verify(await sign(EXAMPLE.call), EXAMPLE.call), true, `call ${n}`)
  expectEqual(verify(header, EXAMPLE.call), false, "replayed")
})

Deno.test("a signature is good for its own method, path, query and secret only", async () => {
  const verify = verifierAt(() => EXAMPLE.seconds)
  const { call } = EXAMPLE
  const others: Record<string, SignedCall> = {
    method: { ...call, method: "GET" },
    path: { ...call, path: "/functions/v1/hooks/on%20pos" },
    "path spelled another way": { ...call, path: "/functions/v1/hooks/on post" },
    query: { ...call, query: "a=2&b=two%20words" },
    "no query": { ...call, query: "" },
  }
  for (const [what, other] of Object.entries(others)) expectEqual(verify(await sign(call), other), false, what)
  expectEqual(verify(await sign(call, { secret: "another-secret" }), call), false, "secret")
  expectEqual(verify(await sign(call), call), true, "the call itself")
})

Deno.test("a header in any other form is refused, and does not use up the nonce", async () => {
  const verify = verifierAt(() => EXAMPLE.seconds)
  const { header, call } = EXAMPLE
  const malformed: Record<string, string | null> = {
    none: null,
    empty: "",
    "the raw secret": EXAMPLE.secret,
    "another version": header.replace("v1", "v2"),
    "no version": header.slice(3),
    "a character short": header.slice(0, -1),
    "a character long": `${header}0`,
    "two joined": `${header}, ${header}`,
    uppercase: header.toUpperCase().replace("V1", "v1"),
    "a nonce that is not hex": header.replace("0001", "zz01"),
    "a time that is not a number": header.replace("1767225600", "17672256e0"),
    "another nonce": header.replace("0001", "0002"),
    "another time": header.replace("1767225600", "1767225601"),
    "a wrong last digit": header.slice(0, -1) + (header.endsWith("0") ? "1" : "0"),
    "a wrong first digit": header.replace(/\.(.)(.{63})$/, (_all, first: string, rest: string) => `.${first === "0" ? "1" : "0"}${rest}`),
  }
  for (const [what, value] of Object.entries(malformed)) expectEqual(verify(value, call), false, what)
  expectEqual(verify(header, call), true, "the header itself")
})

const nonce = (n: number): Uint32Array => Uint32Array.of(n * 2654435761, n, 7, 9)

Deno.test("used nonces are all remembered as the table grows, and forgotten once expired", () => {
  const claim = makeUsedNonces()
  for (let n = 0; n < 20_000; n++) expectEqual(claim(nonce(n), 60, 1), true, `nonce ${n}`)
  for (let n = 0; n < 20_000; n++) expectEqual(claim(nonce(n), 60, 60), false, `nonce ${n} again`)
})

Deno.test("a full table refuses new nonces rather than forgetting one, until some expire", () => {
  const claim = makeUsedNonces(1024)
  let admitted = 0
  while (admitted < 5_000 && claim(nonce(admitted), 60, 1)) admitted++
  expectEqual(admitted, 512, "half the table")
  expectEqual(claim(nonce(0), 60, 60), false, "the first is still known at its last second")
  expectEqual(claim(nonce(9_999), 60, 60), false, "still full")
  expectEqual(claim(nonce(9_999), 121, 61), true, "room again once they expire")
})
