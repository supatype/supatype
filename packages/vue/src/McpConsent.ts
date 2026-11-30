import { Fragment, defineComponent, h, onMounted, ref, shallowRef, watch, type PropType, type VNode } from "vue"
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
 * Fill the `sign-in` slot with the app's own sign-in; it is shown while no one is signed in.
 *
 * @example
 * ```vue
 * <McpConsent :request="{ oauth: client.auth.oauth, authorizationId, serverName: 'Acme Tasks' }" :auth="{ state }">
 *   <template #sign-in><MyLogin /></template>
 * </McpConsent>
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

/** Whether anyone is signed in. What to show when no one is goes in the `sign-in` slot. */
export interface McpConsentAuth {
  state: "loading" | "signed-out" | "signed-in"
  /** Offered when a refusal may be about who is signed in. Omitted, there is no Sign out button. */
  onSignOut?: (() => Promise<void>) | undefined
}

export interface McpConsentOptions {
  /** Where the browser goes once the request is answered. Default: `window.location.assign`. */
  navigate?: ((url: string) => void) | undefined
}

const ROOT = "supatype-mcp-consent"

function defaultNavigate(url: string): void {
  window.location.assign(url)
}

function button(part: string, label: string, onClick: () => void): VNode {
  return h("button", { type: "button", class: `${ROOT}__${part}`, onClick }, label)
}

function notice(state: string, text: string): VNode {
  return h("div", { class: ROOT, "data-state": state }, [h("p", { class: `${ROOT}__notice` }, text)])
}

export const McpConsent = defineComponent({
  name: "McpConsent",
  props: {
    request: { type: Object as PropType<McpConsentRequest>, required: true },
    auth: { type: Object as PropType<McpConsentAuth>, required: true },
    options: { type: Object as PropType<McpConsentOptions>, required: false },
  },
  setup(props, { slots }) {
    const phase = shallowRef<ConsentPhase>({ kind: "loading" })
    const mounted = ref(false)
    const attempt = ref(0)
    let controller: ConsentController | null = null
    onMounted(() => {
      mounted.value = true
    })

    // One controller per request while signed in. Not before mount: a server render asks nothing.
    watch(
      () => [mounted.value, props.auth.state, props.request.oauth, props.request.authorizationId, attempt.value] as const,
      ([isMounted, state], _before, onCleanup) => {
        if (!isMounted || state !== "signed-in") return
        const { oauth, authorizationId } = props.request
        const mine = createConsentController({ oauth, authorizationId, navigate: (url) => (props.options?.navigate ?? defaultNavigate)(url) })
        controller = mine
        phase.value = mine.phase()
        const stop = mine.subscribe(() => {
          phase.value = mine.phase()
        })
        mine.load()
        onCleanup(() => {
          stop()
          mine.dispose()
          controller = null
        })
      },
      { immediate: true },
    )

    const signOut = (onSignOut: () => Promise<void>): void => {
      onSignOut().catch(() => controller?.refuse(CONSENT_TEXT.signOutFailed))
    }

    const refused = (message: string, onSignOut: McpConsentAuth["onSignOut"]): VNode =>
      h("div", { class: ROOT, "data-state": "refused" }, [
        h("h1", { class: `${ROOT}__title` }, CONSENT_TEXT.refusedTitle),
        h("p", { class: `${ROOT}__error`, role: "alert" }, message),
        h("div", { class: `${ROOT}__actions` }, [
          ...(onSignOut === undefined ? [] : [button("sign-out", CONSENT_TEXT.signOut, () => signOut(onSignOut))]),
          button("retry", CONSENT_TEXT.tryAgain, () => {
            attempt.value++
          }),
        ]),
      ])

    const asking = (phaseNow: Extract<ConsentPhase, { kind: "ask" }>): VNode => {
      const { authorization } = phaseNow
      const { client, redirectUri } = authorization
      const headline = consentHeadline(authorization, props.request.serverName)
      const identity = clientIdentity(client)
      return h("div", { class: ROOT, "data-state": "ask" }, [
        h("h1", { class: `${ROOT}__title` }, [h("span", { class: `${ROOT}__client` }, headline.client), headline.rest]),
        ...(identity.host === null
          ? []
          : [
              h("p", { class: `${ROOT}__identified` }, [
                CONSENT_TEXT.identifiedIntro,
                h("strong", { class: `${ROOT}__identified-host` }, identity.host),
                CONSENT_TEXT.identifiedNote,
              ]),
            ]),
        ...(!identity.unverified
          ? []
          : [h("p", { class: `${ROOT}__unverified` }, [h("span", { class: `${ROOT}__badge` }, CONSENT_TEXT.unverifiedBadge), CONSENT_TEXT.unverifiedNote])]),
        ...(client.uri === "" ? [] : [h("p", { class: `${ROOT}__client-uri` }, client.uri)]),
        h("div", { class: `${ROOT}__scopes` }, [
          h("p", { class: `${ROOT}__scopes-intro` }, CONSENT_TEXT.scopesIntro),
          h(
            "ul",
            { "aria-label": CONSENT_TEXT.scopesLabel },
            describeScopes(authorization.scopes).map((words) => h("li", { key: words }, words)),
          ),
        ]),
        h("p", { class: `${ROOT}__redirect` }, [
          CONSENT_TEXT.redirectIntro,
          h("strong", { class: `${ROOT}__host` }, redirectHost(redirectUri)),
          h("br"),
          h("code", { class: `${ROOT}__address` }, redirectUri),
        ]),
        h("p", { class: `${ROOT}__warning`, role: "alert" }, CONSENT_TEXT.warning),
        h("div", { class: `${ROOT}__actions` }, [
          button("deny", CONSENT_TEXT.deny, () => controller?.answer("deny")),
          button("approve", CONSENT_TEXT.approve, () => controller?.answer("approve")),
        ]),
      ])
    }

    return () => {
      const { state, onSignOut } = props.auth
      if (state === "signed-out") return h(Fragment, slots["sign-in"]?.() ?? [])
      if (state === "loading") return notice("loading", CONSENT_TEXT.checkingSignIn)
      const now = phase.value
      if (now.kind === "ask") return asking(now)
      if (now.kind === "refused") return refused(now.message, onSignOut)
      return notice(now.kind, now.kind === "leaving" ? CONSENT_TEXT.leaving : CONSENT_TEXT.checkingRequest)
    }
  },
})
