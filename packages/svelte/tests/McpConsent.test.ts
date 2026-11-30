// @vitest-environment jsdom
/**
 * `McpConsent` for Svelte: the one approval screen, signing the person in first, then showing who is
 * asking and answering Approve or Deny. The behaviour is the one every framework owes, in
 * `describeConsentBinding`; this file only says how to draw it with Svelte.
 */

import { createRawSnippet, flushSync, mount, unmount } from "svelte"
import { describeConsentBinding, type ConsentMountProps } from "../../client/tests/helpers/consent-binding.js"
import McpConsent from "../src/McpConsent.svelte"
import { reactive } from "./reactive.svelte.js"

const signIn = createRawSnippet(() => ({ render: () => "<p>sign in here</p>" }))

describeConsentBinding("Svelte", (props: ConsentMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const auth = reactive({ state: props.state, onSignOut: props.onSignOut })
  const component = mount(McpConsent, {
    target: container,
    props: {
      request: { oauth: props.oauth, authorizationId: props.authorizationId, serverName: props.serverName },
      auth,
      options: { navigate: props.navigate },
      signIn,
    },
  })
  flushSync()
  return {
    container,
    unmount: () => void unmount(component),
    setState: (next) => {
      auth.state = next
      flushSync()
    },
  }
})
