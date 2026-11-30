"use client"

import type { OAuthApi } from "@supatype/client"
import { McpConsent } from "@supatype/react"
import React from "react"
import { browserNavigation } from "../lib/browser-navigation.js"
import { forgetPending } from "../lib/oauth-consent.js"

export interface OAuthConsentProps {
  /** The auth server's consent API, as the signed-in member. */
  oauth: OAuthApi
  authorizationId: string
  /** The project's name, for "wants to access <project>". */
  projectName: string
  /** Offered when the refusal is about who is signed in; a rejection is shown as a refusal. */
  onSignOut(): Promise<void>
}

/** Leave Studio for the client's own address, once the pending sign-in marker has no more use. */
function leaveTo(url: string): void {
  forgetPending()
  browserNavigation.assign(url)
}

/** The page an MCP client's sign-in lands on: `McpConsent`, for a person who is already signed in. */
export function OAuthConsent({ oauth, authorizationId, projectName, onSignOut }: OAuthConsentProps): React.ReactElement {
  return (
    <McpConsent
      request={{ oauth, authorizationId, serverName: projectName }}
      auth={{ state: "signed-in", signIn: null, onSignOut }}
      options={{ navigate: leaveTo }}
    />
  )
}
