import { createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js"
import h from "solid-js/h"
import type { OAuthApi } from "@supatype/client"
import {
  CONSENT_TEXT,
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
 * Written against Solid's hyperscript (`solid-js/h`), so it needs no JSX compiler in this package.
 * It draws in the browser; under server rendering, mount it on the client only.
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
  signIn?: (() => JSX.Element | View) | undefined
}

const ROOT = "supatype-mcp-consent"

/** What `solid-js/h` builds. Solid renders it as it does any element. */
type View = ReturnType<typeof h>

function button(part: string, label: string, onClick: () => void): View {
  return h("button", { type: "button", class: `${ROOT}__${part}`, onClick }, label)
}

function notice(state: string, text: string): View {
  return h("div", { class: ROOT, "data-state": state }, h("p", { class: `${ROOT}__notice` }, text))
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

  const refused = (message: string): View => {
    const { onSignOut } = props.auth
    return h("div", { class: ROOT, "data-state": "refused" }, [
      h("h1", { class: `${ROOT}__title` }, CONSENT_TEXT.refusedTitle),
      h("p", { class: `${ROOT}__error`, role: "alert" }, message),
      h("div", { class: `${ROOT}__actions` }, [
        ...(onSignOut === undefined ? [] : [button("sign-out", CONSENT_TEXT.signOut, () => signOut(onSignOut))]),
        button("retry", CONSENT_TEXT.tryAgain, () => setAttempt((n) => n + 1)),
      ]),
    ])
  }

  const asking = (authorization: Extract<ConsentPhase, { kind: "ask" }>["authorization"]): View => {
    const { client, redirectUri } = authorization
    const headline = consentHeadline(authorization, props.request.serverName)
    return h("div", { class: ROOT, "data-state": "ask" }, [
      h("h1", { class: `${ROOT}__title` }, [h("span", { class: `${ROOT}__client` }, headline.client), headline.rest]),
      ...(client.verified
        ? []
        : [h("p", { class: `${ROOT}__unverified` }, [h("span", { class: `${ROOT}__badge` }, CONSENT_TEXT.unverifiedBadge), CONSENT_TEXT.unverifiedNote])]),
      ...(client.uri === "" ? [] : [h("p", { class: `${ROOT}__client-uri` }, client.uri)]),
      h("div", { class: `${ROOT}__scopes` }, [
        h("p", { class: `${ROOT}__scopes-intro` }, CONSENT_TEXT.scopesIntro),
        h("ul", { "aria-label": CONSENT_TEXT.scopesLabel }, describeScopes(authorization.scopes).map((words) => h("li", {}, words))),
      ]),
      h("p", { class: `${ROOT}__redirect` }, [
        CONSENT_TEXT.redirectIntro,
        h("strong", { class: `${ROOT}__host` }, redirectHost(redirectUri)),
        h("br", {}),
        h("code", { class: `${ROOT}__address` }, redirectUri),
      ]),
      h("p", { class: `${ROOT}__warning`, role: "alert" }, CONSENT_TEXT.warning),
      h("div", { class: `${ROOT}__actions` }, [
        button("deny", CONSENT_TEXT.deny, () => controller?.answer("deny")),
        button("approve", CONSENT_TEXT.approve, () => controller?.answer("approve")),
      ]),
    ])
  }

  const view = createMemo(() => {
    const { state } = props.auth
    if (state === "signed-out") return props.signIn?.()
    if (state === "loading") return notice("loading", CONSENT_TEXT.checkingSignIn)
    const now = phase()
    if (now.kind === "ask") return asking(now.authorization)
    if (now.kind === "refused") return refused(now.message)
    return notice(now.kind, now.kind === "leaving" ? CONSENT_TEXT.leaving : CONSENT_TEXT.checkingRequest)
  })
  // `solid-js/h` types its result as a function of nodes, which `JSX.Element` does not admit, though
  // Solid renders one as it does any element: the one place the two types are told apart.
  return view as unknown as JSX.Element
}
