import { SupatypeError } from "./errors.js"
import { isJsonObject, isNumber, isOneOf, isString, type Guard } from "./json.js"

/**
 * WebAuthn passkey sign-in helpers: turn the auth server's assertion options into browser
 * `PublicKeyCredentialRequestOptions`, run `navigator.credentials.get`, and encode the assertion
 * response as the JSON the auth server's verify endpoint reads.
 */

export interface PasskeyAuthenticationRequest {
  challengeId: string
  options: PublicKeyCredentialRequestOptions
}

const isUserVerification = isOneOf(["required", "preferred", "discouraged"])
const isTransport = isOneOf(["usb", "nfc", "ble", "internal", "hybrid"])

function base64urlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToBase64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function toBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    const source = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    const copy = new Uint8Array(source.length)
    copy.set(source)
    return copy
  }
  return null
}

function invalidOptions(): SupatypeError {
  return new SupatypeError({ message: "The auth server answered /passkeys/authentication/options without valid options" })
}

function toCredentialDescriptors(value: unknown): PublicKeyCredentialDescriptor[] | null {
  if (!Array.isArray(value)) return null
  const descriptors: PublicKeyCredentialDescriptor[] = []
  for (const item of value) {
    if (!isJsonObject(item)) continue
    const id = item["id"]
    if (!isString(id) || id === "") continue
    const descriptor: PublicKeyCredentialDescriptor = { type: "public-key", id: base64urlToBytes(id) }
    const transports = item["transports"]
    if (Array.isArray(transports)) {
      const known: AuthenticatorTransport[] = transports.filter(isTransport as Guard<AuthenticatorTransport>)
      if (known.length > 0) descriptor.transports = known
    }
    descriptors.push(descriptor)
  }
  return descriptors.length > 0 ? descriptors : null
}

function toRequestOptions(raw: unknown): PublicKeyCredentialRequestOptions {
  if (!isJsonObject(raw)) throw invalidOptions()
  const publicKey = raw["publicKey"]
  if (!isJsonObject(publicKey)) throw invalidOptions()
  const challenge = publicKey["challenge"]
  if (!isString(challenge) || challenge === "") throw invalidOptions()
  const options: PublicKeyCredentialRequestOptions = { challenge: base64urlToBytes(challenge) }
  const timeout = publicKey["timeout"]
  if (isNumber(timeout) && timeout > 0) options.timeout = timeout
  const rpId = publicKey["rpId"]
  if (isString(rpId) && rpId !== "") options.rpId = rpId
  const userVerification = publicKey["userVerification"]
  if (isUserVerification(userVerification)) options.userVerification = userVerification
  const allowCredentials = toCredentialDescriptors(publicKey["allowCredentials"])
  if (allowCredentials !== null) options.allowCredentials = allowCredentials
  return options
}

/** Read the `/passkeys/authentication/options` answer into a challenge ID and browser options. */
export function parsePasskeyAuthenticationResponse(body: Record<string, unknown>): PasskeyAuthenticationRequest {
  const challengeId = body["challenge_id"]
  if (!isString(challengeId) || challengeId === "") throw invalidOptions()
  return { challengeId, options: toRequestOptions(body["options"]) }
}

/** Encode a browser assertion credential as the server's credential_response JSON. */
export function serializePasskeyAssertion(credential: unknown): Record<string, unknown> {
  if (!isJsonObject(credential)) {
    throw new SupatypeError({ message: "The authenticator returned no passkey credential" })
  }
  const id = credential["id"]
  const rawId = toBytes(credential["rawId"])
  if (!isString(id) || id === "" || rawId === null || credential["type"] !== "public-key") {
    throw new SupatypeError({ message: "The authenticator returned an unusable passkey credential" })
  }
  const response = credential["response"]
  if (!isJsonObject(response)) {
    throw new SupatypeError({ message: "The authenticator returned no assertion response" })
  }
  const clientDataJSON = toBytes(response["clientDataJSON"])
  const authenticatorData = toBytes(response["authenticatorData"])
  const signature = toBytes(response["signature"])
  if (clientDataJSON === null || authenticatorData === null || signature === null) {
    throw new SupatypeError({ message: "The authenticator returned an incomplete assertion response" })
  }
  const userHandle = toBytes(response["userHandle"])
  return {
    id,
    rawId: bytesToBase64url(rawId),
    type: "public-key",
    ...(credential["authenticatorAttachment"] !== undefined && isString(credential["authenticatorAttachment"]) && {
      authenticatorAttachment: credential["authenticatorAttachment"],
    }),
    clientExtensionResults: isJsonObject(credential["clientExtensionResults"]) ? credential["clientExtensionResults"] : {},
    response: {
      clientDataJSON: bytesToBase64url(clientDataJSON),
      authenticatorData: bytesToBase64url(authenticatorData),
      signature: bytesToBase64url(signature),
      ...(userHandle !== null && userHandle.length > 0 && { userHandle: bytesToBase64url(userHandle) }),
    },
  }
}

function passkeyRequestError(err: unknown): SupatypeError {
  if (err instanceof SupatypeError) return err
  const message = err instanceof Error && err.message !== "" ? err.message : "Passkey sign-in failed"
  return new SupatypeError({ message }, { cause: err })
}

/** Ask the browser for a passkey assertion. Discoverable credentials need no allow list. */
export async function requestPasskeyAssertion(options: PublicKeyCredentialRequestOptions): Promise<Record<string, unknown>> {
  if (typeof navigator === "undefined" || navigator.credentials === undefined || typeof navigator.credentials.get !== "function") {
    throw new SupatypeError({ message: "Passkeys are not supported in this browser" })
  }
  let credential: Credential | null
  try {
    credential = await navigator.credentials.get({ publicKey: options })
  } catch (err) {
    throw passkeyRequestError(err)
  }
  if (credential === null) {
    throw new SupatypeError({ message: "Passkey sign-in was cancelled" })
  }
  return serializePasskeyAssertion(credential)
}
