// @vitest-environment jsdom
/**
 * `McpConsent` for Solid: the one approval screen, signing the person in first, then showing who is
 * asking and answering Approve or Deny. The behaviour is the one every framework owes, in
 * `describeConsentBinding`; this file only says how to draw it with Solid.
 */

import { createComponent, createSignal } from "solid-js"
import h from "solid-js/h"
import { render } from "solid-js/web"
import { describeConsentBinding, type ConsentMountProps } from "../../client/tests/helpers/consent-binding.js"
import { McpConsent } from "../src/McpConsent.js"

describeConsentBinding("Solid", (props: ConsentMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const [state, setState] = createSignal(props.state)
  const dispose = render(
    () =>
      createComponent(McpConsent, {
        request: { oauth: props.oauth, authorizationId: props.authorizationId, serverName: props.serverName },
        get auth() {
          return { state: state(), onSignOut: props.onSignOut }
        },
        options: { navigate: props.navigate },
        signIn: () => h("p", {}, "sign in here"),
      }),
    container,
  )
  return { container, unmount: dispose, setState: (next) => setState(next) }
})
