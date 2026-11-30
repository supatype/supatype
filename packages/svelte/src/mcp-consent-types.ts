import type { Snippet } from "svelte"
import type { OAuthApi } from "@supatype/client"

/** Which request the screen answers, and how to reach the auth server about it. */
export interface McpConsentRequest {
  /** `client.auth.oauth`. */
  oauth: OAuthApi
  /** The `authorization_id` the auth server put in the page's address. */
  authorizationId: string
  /** What the app calls this server, such as `mcp.app.name`: "Claude wants to access <serverName>". */
  serverName: string
}

/** Whether anyone is signed in. What to show when no one is goes in the `signIn` snippet. */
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
  signIn?: Snippet | undefined
}
