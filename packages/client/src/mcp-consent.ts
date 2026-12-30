import { UNREADABLE_RESPONSE, type OAuthApi, type OAuthAuthorization, type OAuthClientInfo } from "./auth-oauth.js"
import type { SupatypeError } from "./errors.js"
import { isRedirectAddress } from "./redirect-address.js"
import { reportThrown } from "./thrown-error.js"

/**
 * What every `McpConsent` screen (React, Vue, Svelte, Solid) shares: the words, the scope and host
 * wording, and the state machine that looks a request up and answers it. A binding owns only how the
 * state is held and drawn, so the behaviour and the text cannot drift between frameworks.
 */

/** The scopes the MCP server defines; anything else is shown as the auth server wrote it. */
export const READ_SCOPE = "mcp:read"
export const WRITE_SCOPE = "mcp:write"

/** What the requested scopes let the app do, in words. Reading is implied by changing. */
export function describeScopes(scopes: readonly string[]): string[] {
  const words: string[] = []
  if (scopes.includes(WRITE_SCOPE)) words.push("Read and change your data")
  else if (scopes.includes(READ_SCOPE)) words.push("Read your data")
  for (const scope of scopes) if (scope !== READ_SCOPE && scope !== WRITE_SCOPE) words.push(scope)
  return words
}

/** The host a redirect address names, so a person can tell where their browser goes. */
export function redirectHost(redirectUri: string): string {
  try {
    return new URL(redirectUri).host
  } catch {
    return redirectUri
  }
}

/** How a client is known to the person at the screen. */
export interface ClientIdentity {
  /** The host of a metadata document client's `client_id` URL, to show prominently. Null for any other client. */
  host: string | null
  /** Whether to warn that the client registered itself. */
  unverified: boolean
}

/**
 * A metadata document client is identified by the host of the URL it publishes, and is not unverified.
 * Only a dynamically registered client keeps the warning. A server that sends no registration type
 * gets what the screen always did: unverified exactly when the client is not verified.
 */
export function clientIdentity(client: OAuthClientInfo): ClientIdentity {
  const { registrationType } = client
  if (registrationType === "metadata_document") return { host: redirectHost(client.id), unverified: false }
  return { host: null, unverified: registrationType === undefined ? !client.verified : registrationType === "dynamic" }
}

/** How far a client can be trusted, from what the auth server knows of it. */
export type ClientTrust = "verified" | "identified" | "unverified"

/** Verified (registered by an administrator), identified by the address it publishes, or unverified. */
export function clientTrust(client: OAuthClientInfo): ClientTrust {
  const { host, unverified } = clientIdentity(client)
  if (unverified) return "unverified"
  return host === null ? "verified" : "identified"
}

/** Every sentence the screen says that is not about one request. */
export const CONSENT_TEXT = {
  checkingSignIn: "Checking sign-in...",
  checkingRequest: "Checking this request...",
  leaving: "Sending you back to the app...",
  refusedTitle: "This request cannot be completed",
  unverifiedBadge: "Unverified",
  verifiedBadge: "Verified",
  identifiedBadge: "Identified by address",
  unverifiedNote: " This app registered itself. Only approve it if you recognise it.",
  identifiedIntro: "Identified by ",
  identifiedNote: " This app is known by the web address it publishes. Only approve it if you recognise that address.",
  scopesIntro: "It will be able to",
  scopesLabel: "Requested access",
  redirectIntro: "After you answer, your browser goes to ",
  warning: "Approve only a connection you started yourself, from a tool you just opened. If you did not start this, deny it.",
  approve: "Approve",
  deny: "Deny",
  signOut: "Sign out",
  tryAgain: "Try again",
  signOutFailed: "Could not sign you out. Try again.",
  badRedirect: "This page will not open the address the app asked to be sent to. Close this page if you did not start this.",
  failed: "Something went wrong. Try again.",
} as const

/** The title: who asks, for what, as whom. `client` is shown apart so a host can emphasise it. */
export function consentHeadline(authorization: OAuthAuthorization, serverName: string): { client: string; rest: string } {
  const { client, user } = authorization
  const { host } = clientIdentity(client)
  return { client: client.name === "" ? (host ?? "An application") : client.name, rest: ` wants to access ${serverName} as ${user.email}` }
}

/** Why a call failed, in words for the person at the screen. */
export function consentRefusal(error: SupatypeError): string {
  const { status } = error
  if (status === 404) {
    return "This request has expired, never existed, or was started by a different account. Start the connection again from your MCP client, signed in as the account that started it."
  }
  if (status === 400) {
    return "This request has already been answered. Start the connection again from your MCP client if you still need it."
  }
  if (status === 401 || status === 403) return "Your sign-in is not valid for this request. Sign in again to continue."
  if (error.code === UNREADABLE_RESPONSE) return "The auth server sent an answer this page could not read. Try again."
  if (status === undefined) return "Could not reach the auth server. Check your connection and try again."
  return `The auth server could not handle this request (HTTP ${status}). Try again.`
}

export type ConsentPhase =
  | { kind: "loading" }
  | { kind: "ask"; authorization: OAuthAuthorization }
  | { kind: "leaving" }
  | { kind: "refused"; message: string }

export type ConsentAnswer = "approve" | "deny"

export interface ConsentControllerOptions {
  /** `client.auth.oauth`. */
  oauth: OAuthApi
  /** The `authorization_id` the auth server put in the page's address. */
  authorizationId: string
  /** Where the browser goes once the request is answered. Only called with an address it may open. */
  navigate: (url: string) => void
}

/** The state of one consent request, and what moves it. */
export interface ConsentController {
  phase(): ConsentPhase
  /** Called after every change of phase. Returns the way to stop listening. */
  subscribe(listener: () => void): () => void
  /** Look the request up: an approved one goes straight on, anything else is asked about. */
  load(): void
  /** Approve or deny the request, then send the browser where the auth server says. */
  answer(action: ConsentAnswer): void
  /** Show a refusal that did not come from the auth server, such as a sign-out that failed. */
  refuse(message: string): void
  /** Stop: a lookup or answer still in flight is ignored when it lands. `load` starts it again. */
  dispose(): void
}

export function createConsentController(options: ConsentControllerOptions): ConsentController {
  const { oauth, authorizationId, navigate } = options
  const listeners = new Set<() => void>()
  let current: ConsentPhase = { kind: "loading" }
  let generation = 0

  const set = (next: ConsentPhase): void => {
    current = next
    for (const listener of [...listeners]) listener()
  }
  const leave = (url: string): void => {
    if (!isRedirectAddress(url)) return set({ kind: "refused", message: CONSENT_TEXT.badRedirect })
    set({ kind: "leaving" })
    navigate(url)
  }
  const failed = (error: unknown): ConsentPhase => {
    reportThrown("McpConsent", error)
    return { kind: "refused", message: CONSENT_TEXT.failed }
  }

  return {
    phase: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    load() {
      const mine = ++generation
      set({ kind: "loading" })
      oauth.getAuthorization(authorizationId).then(
        ({ data, error }) => {
          if (mine !== generation) return
          if (error !== null) return set({ kind: "refused", message: consentRefusal(error) })
          if (data.kind === "redirect") return leave(data.url)
          set({ kind: "ask", authorization: data.authorization })
        },
        (thrown: unknown) => {
          if (mine === generation) set(failed(thrown))
        },
      )
    },
    answer(action) {
      const mine = ++generation
      set({ kind: "leaving" })
      const sent = action === "approve" ? oauth.approve(authorizationId) : oauth.deny(authorizationId)
      sent.then(
        ({ data, error }) => {
          if (mine !== generation) return
          if (error !== null) return set({ kind: "refused", message: consentRefusal(error) })
          leave(data.redirectUrl)
        },
        (thrown: unknown) => {
          if (mine === generation) set(failed(thrown))
        },
      )
    },
    refuse(message) {
      generation++
      set({ kind: "refused", message })
    },
    dispose() {
      generation++
    },
  }
}
