import { type ByteSource, hmacSha256, sha256 } from "../sha256.ts"
import { expectEqual } from "./worker-harness.ts"

const sample = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 37 + length) % 256)
const source = (bytes: Uint8Array): ByteSource => ({ size: bytes.length, at: (i) => bytes[i]! })

Deno.test("sha256 agrees with the platform's across block boundaries and every byte value", async () => {
  for (let length = 0; length <= 300; length++) {
    const platform = new Uint8Array(await crypto.subtle.digest("SHA-256", sample(length)))
    expectEqual(sha256(source(sample(length))).join(","), platform.join(","), `length ${length}`)
  }
})

Deno.test("hmacSha256 agrees with the platform's, for keys shorter and longer than a block", async () => {
  for (const keyLength of [1, 32, 43, 63, 64, 65, 200]) {
    const key = await crypto.subtle.importKey("raw", sample(keyLength), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    for (const length of [0, 1, 55, 56, 64, 150]) {
      const platform = new Uint8Array(await crypto.subtle.sign("HMAC", key, sample(length)))
      expectEqual(hmacSha256(sample(keyLength))(source(sample(length))).join(","), platform.join(","), `key ${keyLength}, message ${length}`)
    }
  }
})
