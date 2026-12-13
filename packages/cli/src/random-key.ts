import { randomBytes } from "node:crypto"

/** A new secret: 32 random bytes as raw base64url, 43 characters. Every generated key and secret starts here. */
export function generateRandomKey(): string {
  return randomBytes(32).toString("base64url")
}
