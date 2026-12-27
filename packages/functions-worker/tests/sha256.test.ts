import { sha256 } from "../sha256.ts"
import { expectEqual } from "./worker-harness.ts"

Deno.test("sha256 agrees with the platform's across block boundaries and every byte value", async () => {
  for (let length = 0; length <= 300; length++) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + length) % 256)
    const platform = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
    const ours = sha256(String.fromCharCode(...bytes))
    expectEqual(ours.join(","), platform.join(","), `length ${length}`)
  }
})
