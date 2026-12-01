import { createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js"
import type { OAuthApi } from "@supatype/client"
import {
  CONSENT_TEXT,
  clientIdentity,
  consentHeadline,
  createConsentController,
  describeScopes,
  redirectHost,
  type ConsentController,
  type ConsentPhase,
} from "@supatype/client/bindings"

/**
 * The one screen where a person approves or denies an app asking to connect: an MCP client such as
 * Claude or Cursor, asking for access to an app's data. Unstyled: semantic markup under stable
 * `supatype-mcp-consent` class names and no inline styles, so it works under a strict CSP.
 *
 * Real Solid JSX, compiled when the package is built: a DOM build for the browser, a server build for
 * Node (so SolidStart can render it) and the JSX source under the `solid` condition.
 *
 * @example
 * ```tsx
 * <McpConsent
 *   request={{ oauth: client.auth.oauth, authorizationId, serverName: "Acme Tasks" }}
 *   auth={{ state: state() }}
 *   signIn={() => <MyLogin />}
 * />
 * ```
 */

/** Which request the screen answers, and how to reach the auth server about it. */
export interface McpConsentRequest {
  /** `client.auth.oauth`. */
  oauth: OAuthApi
  /** The `authorization_id` the auth server put in the page's address. */
  authorizationId: string
  /** What the app calls this server, such as `mcp.app.name`: "Claude wants to access <serverName>". */
  serverName: string
}

/** Whether anyone is signed in. What to show when no one is goes in the `signIn` prop. */
export interface McpConsentAuth {
  state: "loading" | "signed-out" | "signed-in"
  /** Offered when a refusal may be about who is signed in. Omitted, there is no Sign out button. */
  onSignOut?: (() => Promise<void>) | undefined
}

export interface McpConsentOptions {
  /** Where the browser goes once the request is answered. Default: `window.location.assign`. */
  navigate?: ((url: string) => void) | undefined
}

export interface McpConsentProps {
  request: McpConsentRequest
  auth: McpConsentAuth
  options?: McpConsentOptions | undefined
  /** Shown while signed out: the app's own sign-in. */
  signIn?: (() => JSX.Element) | undefined
}

const ROOT = "supatype-mcp-consent"

type Authorization = Extract<ConsentPhase, { kind: "ask" }>["authorization"]

function Notice(props: { state: string; text: string }): JSX.Element {
  return (
    <div class={ROOT} data-state={props.state}>
      <p class={`${ROOT}__notice`}>{props.text}</p>
    </div>
  )
}

function Refused(props: { message: string; onSignOut: (() => void) | undefined; onRetry: () => void }): JSX.Element {
  return (
    <div class={ROOT} data-state="refused">
      <h1 class={`${ROOT}__title`}>{CONSENT_TEXT.refusedTitle}</h1>
      <p class={`${ROOT}__error`} role="alert">
        {props.message}
      </p>
      <div class={`${ROOT}__actions`}>
        {props.onSignOut === undefined ? null : (
          <button type="button" class={`${ROOT}__sign-out`} onClick={props.onSignOut}>
            {CONSENT_TEXT.signOut}
          </button>
        )}
        <button type="button" class={`${ROOT}__retry`} onClick={props.onRetry}>
          {CONSENT_TEXT.tryAgain}
        </button>
      </div>
    </div>
  )
}

function Asking(props: { authorization: Authorization; serverName: string; onAnswer: (answer: "approve" | "deny") => void }): JSX.Element {
  const { client, redirectUri, scopes } = props.authorization
  const headline = consentHeadline(props.authorization, props.serverName)
  const identity = clientIdentity(client)
  return (
    <div class={ROOT} data-state="ask">
      <h1 class={`${ROOT}__title`}>
        <span class={`${ROOT}__client`}>{headline.client}</span>
        {headline.rest}
      </h1>
      {identity.host === null ? null : (
        <p class={`${ROOT}__identified`}>
          {CONSENT_TEXT.identifiedIntro}
          <strong class={`${ROOT}__identified-host`}>{identity.host}</strong>
          {CONSENT_TEXT.identifiedNote}
        </p>
      )}
      {identity.unverified ? (
        <p class={`${ROOT}__unverified`}>
          <span class={`${ROOT}__badge`}>{CONSENT_TEXT.unverifiedBadge}</span>
          {CONSENT_TEXT.unverifiedNote}
        </p>
      ) : null}
      {client.uri === "" ? null : <p class={`${ROOT}__client-uri`}>{client.uri}</p>}
      <div class={`${ROOT}__scopes`}>
        <p class={`${ROOT}__scopes-intro`}>{CONSENT_TEXT.scopesIntro}</p>
        <ul aria-label={CONSENT_TEXT.scopesLabel}>
          {describeScopes(scopes).map((words) => (
            <li>{words}</li>
          ))}
        </ul>
      </div>
      <p class={`${ROOT}__redirect`}>
        {CONSENT_TEXT.redirectIntro}
        <strong class={`${ROOT}__host`}>{redirectHost(redirectUri)}</strong>
        <br />
        <code class={`${ROOT}__address`}>{redirectUri}</code>
      </p>
      <p class={`${ROOT}__warning`} role="alert">
        {CONSENT_TEXT.warning}
      </p>
      <div class={`${ROOT}__actions`}>
        <button type="button" class={`${ROOT}__deny`} onClick={() => props.onAnswer("deny")}>
          {CONSENT_TEXT.deny}
        </button>
        <button type="button" class={`${ROOT}__approve`} onClick={() => props.onAnswer("approve")}>
          {CONSENT_TEXT.approve}
        </button>
      </div>
    </div>
  )
}

export function McpConsent(props: McpConsentProps): JSX.Element {
  const [phase, setPhase] = createSignal<ConsentPhase>({ kind: "loading" })
  const [attempt, setAttempt] = createSignal(0)
  let controller: ConsentController | null = null

  // One controller per request while signed in. An effect, so a server render asks nothing.
  createEffect(() => {
    attempt()
    if (props.auth.state !== "signed-in") return
    const { oauth, authorizationId } = props.request
    const mine = createConsentController({
      oauth,
      authorizationId,
      navigate: (url) => (props.options?.navigate ?? ((to: string) => window.location.assign(to)))(url),
    })
    controller = mine
    setPhase(() => mine.phase())
    const stop = mine.subscribe(() => setPhase(() => mine.phase()))
    mine.load()
    onCleanup(() => {
      stop()
      mine.dispose()
      controller = null
    })
  })

  const signOut = (onSignOut: () => Promise<void>): void => {
    onSignOut().catch(() => controller?.refuse(CONSENT_TEXT.signOutFailed))
  }

  const view = createMemo((): JSX.Element => {
    const { state, onSignOut } = props.auth
    if (state === "signed-out") return props.signIn?.()
    if (state === "loading") return <Notice state="loading" text={CONSENT_TEXT.checkingSignIn} />
    const now = phase()
    if (now.kind === "ask") {
      return <Asking authorization={now.authorization} serverName={props.request.serverName} onAnswer={(answer) => controller?.answer(answer)} />
    }
    if (now.kind === "refused") {
      return (
        <Refused
          message={now.message}
          onSignOut={onSignOut === undefined ? undefined : () => signOut(onSignOut)}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )
    }
    return <Notice state={now.kind} text={now.kind === "leaving" ? CONSENT_TEXT.leaving : CONSENT_TEXT.checkingRequest} />
  })
  return <>{view()}</>
}
